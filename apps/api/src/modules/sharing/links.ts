// Enlaces entre pantallas (docs/compartir-pantallas/ENLACES.md). Una pantalla hace `send` con el evento de su enlace
// (mensaje, latido, pelota, chat o sync) y el servidor lo reenvía como `event` a las demás pantallas del enlace.
// Cada entrega comprueba el permiso en ese momento: nada se guarda como concedido.
import { and, count, eq, inArray, ne, or, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { Logger } from 'pino'
import type { RedisClientType as Redis } from 'redis'
import {
	LINK_KINDS,
	LINK_RATE_PER_MINUTE,
	MAX_LINKS,
	type Link,
	type LinkInput,
	type LinkKind,
	type LinkPatchInput,
	type Permission,
} from '@atekos/shared'
import { TEXT_MAX_BYTES } from '@atekos/shared/v2'
import { displayLinkMembers as lm, displayLinks as links, displayMembers as m, displays, users } from '../../db/schema'
import { AppError, NotFound, Unprocessable } from '../../shared/errors'
import type { SendEvent } from '../displays/application/mdp2/events'
import { quotaExceeded } from '../displays/application/mdp2/issues'
import type { SetVars } from '../displays/application/mdp2/vars'
import type { DeviceEvent, DisplayRecord, DisplayRepository } from '../displays/domain/ports'
import { clip, CHAT_LINES } from './rooms'
import { blocked } from './sharing'

type Deps = {
	db: NodePgDatabase
	repo: DisplayRepository
	redis: Redis
	setVars: SetVars
	sendEvent: SendEvent
	logger: Logger
}
type LinkRow = typeof links.$inferSelect

const asUser = (userId: string) => ({ kind: 'user' as const, userId })
const needs = (kind: LinkKind): Permission[] => (LINK_KINDS[kind].datos ? ['mensajes', 'datos'] : ['mensajes'])
const CHAT_DAYS = 30

export function makeLinks({ db, repo, redis, setVars, sendEvent, logger }: Deps) {
	/** Si `userId` puede mandar a la pantalla `to` lo que pide `need`: dueño, o invitado activo con esos permisos. */
	async function reaches(userId: string, to: DisplayRecord, need: Permission[]) {
		if (to.ownerId === userId) return true
		const [row] = await db
			.select({ permissions: m.permissions, paused: displays.sharingPaused })
			.from(m)
			.innerJoin(displays, eq(displays.id, m.displayId))
			.where(and(eq(m.displayId, to.id), eq(m.userId, userId), eq(m.status, 'active')))
		return !!row && !row.paused && need.every((p) => row.permissions.includes(p))
	}

	// Recibe quien lo permite: el dueño de la pantalla de destino aceptó al crear el enlace, o el que manda tiene
	// el permiso en ella. Un bloqueo entre los dos corta siempre.
	async function mayDeliver(link: LinkRow, from: DisplayRecord, to: DisplayRecord) {
		if (to.protocol !== 2) return false
		if (to.ownerId === from.ownerId) return true
		if (await blocked(db, from.ownerId, to.ownerId)) return false
		return to.ownerId === link.ownerId || reaches(from.ownerId, to, needs(link.kind))
	}

	/** Las pantallas que se pueden meter en un enlace: propias o compartidas conmigo con «mensajes». */
	async function pick(userId: string, ids: string[], kind: LinkKind) {
		const unique = [...new Set(ids)]
		if (unique.length < 2) throw Unprocessable('link_too_small', 'Un enlace junta al menos dos pantallas')
		const found = await Promise.all(unique.map((id) => repo.findById(id)))
		for (const d of found)
			if (!d || d.protocol !== 2 || !(await reaches(userId, d, needs(kind).slice(0, 1)))) throw NotFound('Pantalla')
		return unique
	}

	async function load(linkIds: string[], userId: string): Promise<Link[]> {
		if (!linkIds.length) return []
		const [rows, members] = await Promise.all([
			db
				.select({ link: links, owner: users.username })
				.from(links)
				.innerJoin(users, eq(users.id, links.ownerId))
				.where(inArray(links.id, linkIds))
				.orderBy(links.createdAt),
			db
				.select({
					linkId: lm.linkId,
					id: displays.id,
					name: displays.name,
					ownerId: displays.ownerId,
					owner: users.username,
				})
				.from(lm)
				.innerJoin(displays, eq(displays.id, lm.displayId))
				.innerJoin(users, eq(users.id, displays.ownerId))
				.where(inArray(lm.linkId, linkIds)),
		])
		return rows.map(({ link, owner }) => ({
			id: link.id,
			name: link.name,
			kind: link.kind,
			event: LINK_KINDS[link.kind].event,
			owner,
			isOwner: link.ownerId === userId,
			paused: link.paused,
			displays: members
				.filter((x) => x.linkId === link.id)
				.map((x) => ({ id: x.id, name: x.name, owner: x.owner, mine: x.ownerId === userId })),
		}))
	}

	async function own(userId: string, linkId: string) {
		const [link] = await db
			.select()
			.from(links)
			.where(and(eq(links.id, linkId), eq(links.ownerId, userId)))
		if (!link) throw NotFound('Enlace')
		return link
	}

	// Cada enlace manda como mucho LINK_RATE_PER_MINUTE eventos por minuto: un ping pong entre reglas no se desboca.
	async function takeSlot(linkId: string) {
		const key = `link:rate:${linkId}:${Math.floor(Date.now() / 60_000)}`
		const n = await redis.incr(key)
		if (n === 1) await redis.expire(key, 120)
		return n <= LINK_RATE_PER_MINUTE
	}

	async function deliver(owner: string, d: DisplayRecord, send: () => Promise<unknown>) {
		try {
			await send()
		} catch (err) {
			// desconectada o sin la plantilla adecuada: las demás siguen
			if (!(err instanceof AppError)) logger.warn({ err, displayId: d.id, owner }, 'enlace no entregado')
		}
	}

	async function chat(link: LinkRow, from: DisplayRecord, de: string, texto: string, targets: DisplayRecord[]) {
		const key = `link:chat:${link.id}`
		await redis.rPush(key, clip(`${de}: ${texto}`, TEXT_MAX_BYTES))
		await redis.lTrim(key, -CHAT_LINES, -1)
		await redis.expire(key, CHAT_DAYS * 86_400)
		const lines = await redis.lRange(key, 0, -1)
		const vars = Object.fromEntries(
			Array.from({ length: CHAT_LINES }, (_, i) => [`chat${i + 1}`, lines[i - (CHAT_LINES - lines.length)] ?? '']),
		)
		// también a la que lo mandó: ve su línea en la conversación
		for (const to of [from, ...targets])
			await deliver(to.ownerId, to, async () => {
				await setVars.execute(asUser(to.ownerId), to.hardwareId, vars, 'merge')
				await sendEvent.execute(asUser(to.ownerId), to.hardwareId, { name: 'chat', v: { de } })
			})
	}

	return {
		/** Los enlaces que creé y aquellos en los que está alguna pantalla mía. */
		async list(userId: string): Promise<Link[]> {
			const rows = await db
				.selectDistinct({ id: links.id })
				.from(links)
				.leftJoin(lm, eq(lm.linkId, links.id))
				.leftJoin(displays, eq(displays.id, lm.displayId))
				.where(or(eq(links.ownerId, userId), eq(displays.ownerId, userId)))
			return load(
				rows.map((r) => r.id),
				userId,
			)
		},

		async create(userId: string, input: LinkInput): Promise<Link> {
			const ids = await pick(userId, input.displays, input.kind)
			const id = await db.transaction(async (tx) => {
				await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update')
				const [used] = await tx.select({ n: count() }).from(links).where(eq(links.ownerId, userId))
				if (used!.n >= MAX_LINKS) throw quotaExceeded(`Máximo ${MAX_LINKS} enlaces propios`, 'Borra uno')
				const [link] = await tx
					.insert(links)
					.values({ ownerId: userId, name: input.name, kind: input.kind })
					.returning({ id: links.id })
				await tx.insert(lm).values(ids.map((displayId) => ({ linkId: link!.id, displayId })))
				return link!.id
			})
			return (await load([id], userId))[0]!
		},

		async patch(userId: string, linkId: string, input: LinkPatchInput): Promise<Link> {
			const link = await own(userId, linkId)
			const ids = input.displays && (await pick(userId, input.displays, link.kind))
			await db.transaction(async (tx) => {
				if (input.name !== undefined || input.paused !== undefined)
					await tx
						.update(links)
						.set({
							...(input.name !== undefined && { name: input.name }),
							...(input.paused !== undefined && { paused: input.paused }),
						})
						.where(eq(links.id, linkId))
				if (ids) {
					await tx.delete(lm).where(eq(lm.linkId, linkId))
					await tx.insert(lm).values(ids.map((displayId) => ({ linkId, displayId })))
				}
			})
			return (await load([linkId], userId))[0]!
		},

		/** Quien lo creó lo borra; el dueño de una pantalla del enlace saca las suyas. */
		async remove(userId: string, linkId: string) {
			const [link] = await db.select().from(links).where(eq(links.id, linkId))
			if (!link) throw NotFound('Enlace')
			if (link.ownerId === userId) return void (await db.delete(links).where(eq(links.id, linkId)))
			const rows = await db
				.delete(lm)
				.where(
					and(
						eq(lm.linkId, linkId),
						sql`exists(select 1 from ${displays} where ${displays.id} = ${lm.displayId} and ${displays.ownerId} = ${userId})`,
					),
				)
				.returning()
			if (!rows.length) throw NotFound('Enlace')
		},

		/** Enganche de los eventos de la pantalla (ReceiveEvent): reenvía a las demás del enlace. */
		async forward(d: DisplayRecord, event: DeviceEvent) {
			const kinds = (Object.keys(LINK_KINDS) as LinkKind[]).filter((k) => LINK_KINDS[k].event === event.name)
			if (!kinds.length) return
			const rows = await db
				.select({ link: links })
				.from(lm)
				.innerJoin(links, eq(links.id, lm.linkId))
				.where(and(eq(lm.displayId, d.id), eq(links.paused, false), inArray(links.kind, kinds)))
			if (!rows.length) return
			const [sender] = await db.select({ u: users.username }).from(users).where(eq(users.id, d.ownerId))
			const de = clip(sender?.u ?? '', TEXT_MAX_BYTES)
			const data = Object.fromEntries(event.data)
			const texto = clip(String(data.texto ?? ''), TEXT_MAX_BYTES)
			for (const { link } of rows) {
				if (!(await takeSlot(link.id))) {
					logger.info({ linkId: link.id }, 'enlace: tope por minuto')
					continue
				}
				const others = await db
					.select({ id: lm.displayId })
					.from(lm)
					.where(and(eq(lm.linkId, link.id), ne(lm.displayId, d.id)))
				const targets: DisplayRecord[] = []
				for (const { id } of others) {
					const to = await repo.findById(id)
					if (to && (await mayDeliver(link, d, to))) targets.push(to)
				}
				if (link.kind === 'chat') {
					if (texto) await chat(link, d, de, texto, targets)
					continue
				}
				const v = link.kind === 'sincronizar' ? { ...data, de } : link.kind === 'mensaje' ? { texto, de } : { de }
				for (const to of targets)
					await deliver(to.ownerId, to, () =>
						sendEvent.execute(asUser(to.ownerId), to.hardwareId, { name: event.name, v }),
					)
			}
		},
	}
}
export type Links = ReturnType<typeof makeLinks>
