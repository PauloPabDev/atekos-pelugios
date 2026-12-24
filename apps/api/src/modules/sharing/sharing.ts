// Pantallas compartidas (docs/compartir-pantallas/PLAN.md). Denegado por defecto: un invitado no llega a ninguna ruta
// del dueño. Solo a las de aquí, que comprueban su permiso y llaman al caso de uso en nombre del dueño.
import { and, count, desc, eq, lt, ne, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import {
	DisplayHardwareId,
	LINK_SCENES,
	MAX_MEMBERS,
	MESSAGE_DAYS,
	Permission,
	type Activity,
	type LinkKind,
	type Members,
	type SharedList,
	type SharedView,
} from '@atekos/shared'
import {
	displayActivity as activity,
	displayMembers as m,
	displays,
	roomMembers,
	rooms,
	userBlocks as blocks,
	users,
} from '../../db/schema'
import { AppError, Conflict, Forbidden, NotFound, Unprocessable } from '../../shared/errors'
import type { Actor } from '../devices/domain/policy'
import type { Library } from '../community/library'
import { findV2 } from '../displays/application/access'
import { toAssetInput } from '../displays/application/mdp2/assets'
import type { SendEvent } from '../displays/application/mdp2/events'
import type { PutTemplateV2 } from '../displays/application/mdp2/template'
import type { GetDisplayState } from '../displays/application/mdp2/state'
import { quotaExceeded } from '../displays/application/mdp2/issues'
import { templateAssets } from '../displays/application/mdp2/sync'
import { deviceVars, templateLists, type SetVars } from '../displays/application/mdp2/vars'
import type { PatchDisplay } from '../displays/application/patch-display'
import type { DisplayAssetRepository, DisplayPresence, DisplayRepository } from '../displays/domain/ports'

type Deps = {
	db: NodePgDatabase
	repo: DisplayRepository
	presence: DisplayPresence
	assets: DisplayAssetRepository
	library: Library
	patch: PatchDisplay
	setVars: SetVars
	sendEvent: SendEvent
	putTemplate: PutTemplateV2
	getState: GetDisplayState
}
type Act = { vars: unknown; mode: 'merge' | 'replace' } | { event: { name: string; v?: unknown } }
type User = Actor & { kind: 'user' }

const asUser = (userId: string): User => ({ kind: 'user', userId })
const ALL = Permission.options
export const expired = () => new Date(Date.now() - MESSAGE_DAYS * 86_400_000)

export const findUser = async (db: NodePgDatabase, username: string) => {
	const [u] = await db
		.select({ id: users.id, username: users.username })
		.from(users)
		.where(eq(users.username, username))
	return u
}

/** Si cualquiera de los dos bloqueó al otro. */
export const blocked = async (db: NodePgDatabase, a: string, b: string) => {
	const [row] = await db
		.select()
		.from(blocks)
		.where(or(and(eq(blocks.userId, a), eq(blocks.blockedId, b)), and(eq(blocks.userId, b), eq(blocks.blockedId, a))))
		.limit(1)
	return !!row
}

export const cannotInvite = () => Unprocessable('cannot_invite', 'No se puede invitar a esa persona')

export function makeSharing({ db, repo, presence, assets, library, patch, setVars, sendEvent, putTemplate, getState }: Deps) {
	const member = (displayId: string, userId: string) => and(eq(m.displayId, displayId), eq(m.userId, userId))

	// El registro que ven dueño e invitados; se guarda lo mismo que los mensajes
	async function log(displayId: string, userId: string, action: string, detail = '') {
		const entry = { displayId, userId, action, detail: detail.slice(0, 120) }
		// La web manda cada cambio solo: repetir lo mismo en un minuto actualiza la línea en vez de llenar el historial
		const [last] = await db
			.select()
			.from(activity)
			.where(eq(activity.displayId, displayId))
			.orderBy(desc(activity.createdAt))
			.limit(1)
		const again =
			last?.userId === userId &&
			last.action === action &&
			last.detail === entry.detail &&
			Date.now() - last.createdAt.getTime() < 60_000
		if (again) await db.update(activity).set({ createdAt: new Date() }).where(eq(activity.id, last.id))
		else await db.insert(activity).values(entry)
		await db.delete(activity).where(and(eq(activity.displayId, displayId), lt(activity.createdAt, expired())))
	}

	async function recent(displayId: string): Promise<Activity[]> {
		const rows = await db
			.select({ row: activity, who: users.username })
			.from(activity)
			.innerJoin(users, eq(users.id, activity.userId))
			.where(eq(activity.displayId, displayId))
			.orderBy(desc(activity.createdAt))
			.limit(20)
		return rows.map(({ row, who }) => ({
			id: row.id,
			who,
			action: row.action,
			detail: row.detail,
			at: row.createdAt.toISOString(),
		}))
	}

	// La puerta de todo lo compartido. Sin ser dueño ni invitado activo, o en pausa, la pantalla no existe.
	async function gate(userId: string, displayId: string, need?: Permission) {
		const d = await repo.findById(displayId)
		if (!d || d.protocol !== 2) throw NotFound('Pantalla')
		if (d.ownerId === userId) return { d, isOwner: true, permissions: [...ALL] }
		const [row] = await db
			.select({ permissions: m.permissions, paused: displays.sharingPaused })
			.from(m)
			.innerJoin(displays, eq(displays.id, m.displayId))
			.where(and(member(displayId, userId), eq(m.status, 'active')))
		if (!row || row.paused) throw NotFound('Pantalla')
		if (need && !row.permissions.includes(need)) throw Forbidden()
		return { d, isOwner: false, permissions: row.permissions }
	}

	async function message(userId: string, displayId: string, input: { name: string; v?: unknown }) {
		const { d, permissions } = await gate(userId, displayId, 'mensajes')
		// un evento puede llevar variables: eso ya es cambiar datos
		if (input.v !== undefined && !permissions.includes('datos')) throw Forbidden()
		await sendEvent.execute(asUser(d.ownerId), d.hardwareId, input)
		await log(d.id, userId, 'envió el evento', input.name)
	}

	async function setData(userId: string, displayId: string, body: unknown) {
		const { d } = await gate(userId, displayId, 'datos')
		await setVars.execute(asUser(d.ownerId), d.hardwareId, body, 'merge')
		await log(d.id, userId, 'cambió datos', Object.keys(body as object).join(', '))
	}

	// por hardwareId (md-…) o por id
	async function byRef(ref: string) {
		const uuid = z.uuid().safeParse(ref)
		if (uuid.success) return repo.findById(uuid.data)
		const id = DisplayHardwareId.safeParse(ref)
		return id.success ? repo.findByHardwareId(id.data) : null
	}

	/** Datos o un evento, como dueño o como invitado con el permiso. Un invitado solo combina datos, nunca reemplaza. */
	async function act(userId: string, displayId: string, what: Act) {
		if ('vars' in what) {
			const { d, isOwner } = await gate(userId, displayId, 'datos')
			if (isOwner) return void (await setVars.execute(asUser(d.ownerId), d.hardwareId, what.vars, what.mode))
			// reemplazar borraría lo que el dueño puso
			if (what.mode === 'replace') throw Forbidden()
			return setData(userId, d.id, what.vars)
		}
		const { d, isOwner } = await gate(userId, displayId, 'mensajes')
		if (isOwner) return void (await sendEvent.execute(asUser(d.ownerId), d.hardwareId, what.event))
		await message(userId, d.id, what.event)
	}

	const owned = (userId: string, hardwareId: string) => {
		const id = DisplayHardwareId.safeParse(hardwareId)
		if (!id.success) throw NotFound('Pantalla')
		return findV2(repo, asUser(userId), id.data)
	}

	const usernameOf = async (userId: string) =>
		(await db.select({ u: users.username }).from(users).where(eq(users.id, userId)))[0]?.u ?? ''

	// Con la pantalla bloqueada, dos invitaciones a la vez no pasan del tope
	const addMember = (displayId: string, values: typeof m.$inferInsert) =>
		db.transaction(async (tx) => {
			await tx.select({ id: displays.id }).from(displays).where(eq(displays.id, displayId)).for('update')
			const [others] = await tx
				.select({ n: count() })
				.from(m)
				.where(and(eq(m.displayId, displayId), ne(m.userId, values.userId)))
			if (others!.n >= MAX_MEMBERS)
				throw quotaExceeded(`Máximo ${MAX_MEMBERS} invitados por pantalla`, 'Quita a alguien')
			await tx
				.insert(m)
				.values(values)
				.onConflictDoUpdate({
					target: [m.displayId, m.userId],
					set: { status: values.status!, permissions: values.permissions!, link: values.link ?? false },
				})
		})

	return {
		gate,

		/** Lo que el dueño cambia por sus rutas de siempre, si la pantalla tiene invitados. */
		async logOwner(userId: string, hardwareId: string, action: string, detail = '') {
			const d = await repo.findByHardwareId(hardwareId)
			if (!d || d.ownerId !== userId) return
			const [shared] = await db.select().from(m).where(eq(m.displayId, d.id)).limit(1)
			if (shared) await log(d.id, userId, action, detail)
		},

		// ---------- Dueño ----------
		async members(userId: string, hardwareId: string): Promise<Members> {
			const d = await owned(userId, hardwareId)
			const [[state], members] = await Promise.all([
				db.select({ paused: displays.sharingPaused }).from(displays).where(eq(displays.id, d.id)),
				db
					.select({ userId: m.userId, username: users.username, status: m.status, permissions: m.permissions })
					.from(m)
					.innerJoin(users, eq(users.id, m.userId))
					.where(eq(m.displayId, d.id))
					.orderBy(m.createdAt),
			])
			return { paused: state!.paused, members, activity: await recent(d.id) }
		},

		async invite(
			userId: string,
			hardwareId: string,
			input: { username: string; permissions: Permission[]; link: boolean },
		) {
			const d = await owned(userId, hardwareId)
			const guest = await findUser(db, input.username)
			if (!guest) throw NotFound('Usuario')
			if (guest.id === userId || (await blocked(db, userId, guest.id))) throw cannotInvite()
			const [existing] = await db.select().from(m).where(member(d.id, guest.id))
			if (existing?.status === 'active') throw Conflict('Esa persona ya tiene acceso')
			await addMember(d.id, {
				displayId: d.id,
				userId: guest.id,
				status: 'invited',
				permissions: [...new Set(input.permissions)],
				link: input.link,
			})
			await log(d.id, userId, 'invitó a', guest.username)
		},

		async setPermissions(userId: string, hardwareId: string, guestId: string, permissions: Permission[]) {
			const d = await owned(userId, hardwareId)
			const rows = await db
				.update(m)
				.set({ permissions: [...new Set(permissions)] })
				.where(member(d.id, guestId))
				.returning()
			if (!rows.length) throw NotFound('Invitado')
			await log(d.id, userId, 'cambió permisos de', await usernameOf(guestId))
		},

		async remove(userId: string, hardwareId: string, guestId: string) {
			const d = await owned(userId, hardwareId)
			const rows = await db.delete(m).where(member(d.id, guestId)).returning()
			if (!rows.length) throw NotFound('Invitado')
			await log(d.id, userId, 'quitó a', await usernameOf(guestId))
		},

		async pause(userId: string, hardwareId: string, paused: boolean) {
			const d = await owned(userId, hardwareId)
			await db.update(displays).set({ sharingPaused: paused }).where(eq(displays.id, d.id))
			await log(d.id, userId, paused ? 'pausó el acceso' : 'reanudó el acceso')
		},

		// ---------- Invitado ----------
		async list(userId: string): Promise<SharedList> {
			const [rows, mine] = await Promise.all([
				db
					.select({ row: m, name: displays.name, owner: users.username, paused: displays.sharingPaused })
					.from(m)
					.innerJoin(displays, eq(displays.id, m.displayId))
					.innerJoin(users, eq(users.id, displays.ownerId))
					.where(eq(m.userId, userId))
					.orderBy(m.createdAt),
				db
					.select({ userId: blocks.blockedId, username: users.username })
					.from(blocks)
					.innerJoin(users, eq(users.id, blocks.blockedId))
					.where(eq(blocks.userId, userId)),
			])
			const base = ({ row, name, owner }: (typeof rows)[number]) => ({
				id: row.displayId,
				name,
				owner,
				permissions: row.permissions,
			})
			return {
				invitations: rows.filter((r) => r.row.status === 'invited').map((r) => ({ ...base(r), link: r.row.link })),
				displays: rows.filter((r) => r.row.status === 'active').map((r) => ({ ...base(r), paused: r.paused })),
				blocks: mine,
			}
		},

		async accept(userId: string, displayId: string, link?: { deviceId: string; permissions: Permission[] }) {
			const [invitation] = await db
				.select({ link: m.link, ownerId: displays.ownerId })
				.from(m)
				.innerJoin(displays, eq(displays.id, m.displayId))
				.where(and(member(displayId, userId), eq(m.status, 'invited')))
			if (!invitation) throw NotFound('Invitación')
			if (link) {
				// vincular: quien lo propuso ya consintió, entra directo en mi pantalla
				if (!invitation.link) throw Unprocessable('not_a_link', 'Esa invitación no pide vincular')
				const mine = await owned(userId, link.deviceId)
				await addMember(mine.id, {
					displayId: mine.id,
					userId: invitation.ownerId,
					status: 'active',
					permissions: [...new Set(link.permissions)],
				})
				await log(mine.id, userId, 'vinculó con', await usernameOf(invitation.ownerId))
			}
			await db.update(m).set({ status: 'active' }).where(member(displayId, userId))
			await log(displayId, userId, 'aceptó la invitación')
		},

		async leave(userId: string, displayId: string) {
			const [row] = await db.delete(m).where(member(displayId, userId)).returning()
			if (!row) throw NotFound('Pantalla')
			await log(displayId, userId, row.status === 'active' ? 'salió' : 'rechazó la invitación')
		},

		// ---------- Lo que se ve y se hace (dueño o invitado) ----------
		async view(userId: string, displayId: string): Promise<SharedView> {
			const { d, isOwner, permissions } = await gate(userId, displayId)
			const [templates, online, owner, linked] = await Promise.all([
				repo.listTemplatesV2(d.id),
				presence.isOnline(d.id),
				usernameOf(d.ownerId),
				isOwner
					? []
					: db
							.select({ id: displays.id, name: displays.name })
							.from(displays)
							.innerJoin(m, and(eq(m.displayId, displays.id), eq(m.userId, d.ownerId), eq(m.status, 'active')))
							.where(eq(displays.ownerId, userId)),
			])
			const active = templates.find((t) => t.template.id === d.activeTemplateId)!
			return {
				id: d.id,
				name: d.name,
				owner,
				isOwner,
				online,
				permissions,
				template: active.template,
				rev: active.rev,
				// lo que la placa muestra; de las constantes, solo las que la plantilla activa declara
				vars: deviceVars(
					{
						values: d.values,
						constants: Object.fromEntries(
							Object.entries(d.constants).filter(([k]) => Object.hasOwn(active.template.vars ?? {}, k)),
						),
					},
					templateLists(active.template),
				),
				templates: templates.map((t) => ({ id: t.template.id, enabled: t.enabled })),
				activity: await recent(d.id),
				linked,
			}
		},

		async assets(userId: string, displayId: string) {
			const { d } = await gate(userId, displayId)
			const active = (await repo.listTemplatesV2(d.id)).find((t) => t.template.id === d.activeTemplateId)!
			const found = await Promise.all(templateAssets(active.template).map((id) => assets.find(d.id, id)))
			return Object.fromEntries(found.flatMap((a) => (a ? [[a.id, toAssetInput(a)]] : [])))
		},

		message,
		setData,

		/** Lo que la pantalla dice tener ahora: quien puede cambiar datos lo usa para saber que llegaron. */
		async state(userId: string, displayId: string) {
			const { d } = await gate(userId, displayId, 'datos')
			return getState.execute(asUser(d.ownerId), d.hardwareId, 2000)
		},

		// ---------- Una pantalla, propia o compartida (MCP sencillo y tokens por pantalla) ----------
		/** La pantalla por su md-… o por su id: el invitado solo conoce el id de la ajena. Sin acceso, no existe. */
		async resolve(userId: string, ref: string) {
			const d = await byRef(ref)
			if (!d) throw NotFound('Pantalla')
			return gate(userId, d.id)
		},

		act,

		// ---------- Token por pantalla (PLAN.md, regla 2) ----------
		/**
		 * Manda datos o un evento con un token por pantalla. Vale si la pantalla está en el token, el token tiene el scope
		 * y quien lo creó sigue siendo dueño, o invitado activo con el permiso, en esta misma petición (sin caché).
		 */
		async viaToken(actor: Actor & { kind: 'token' }, ref: string, what: Act) {
			const d = await byRef(ref)
			if (!d || !actor.displayIds?.includes(d.id)) throw NotFound('Pantalla')
			const has = (s: 'display:vars' | 'display:events') => actor.scopes.includes(s)
			if ('vars' in what ? !has('display:vars') : !has('display:events')) throw Forbidden()
			if ('event' in what && what.event.v !== undefined && !has('display:vars')) throw Forbidden()
			await act(actor.userId, d.id, what)
		},

		/** Pone en la pantalla la escena de un tipo de enlace (LINK_SCENES): el dueño, o un invitado con «plantillas». */
		async linkScene(userId: string, displayId: string, kind: LinkKind) {
			const { d } = await gate(userId, displayId, 'plantillas')
			const scene = LINK_SCENES[kind]
			await putTemplate.execute(asUser(d.ownerId), d.hardwareId, scene)
			await log(d.id, userId, 'cambió la plantilla', scene.id)
			return { templateId: scene.id }
		},

		async setTemplate(userId: string, displayId: string, input: { templateId: string } | { libraryId: string }) {
			const { d } = await gate(userId, displayId, 'plantillas')
			const owner = asUser(d.ownerId)
			let templateId: string
			if ('templateId' in input) {
				templateId = input.templateId
				await patch.execute(owner, d.hardwareId, { activeTemplateId: templateId })
			} else {
				// de la biblioteca de quien actúa; nunca pisa las del dueño
				templateId = (await library.apply(owner, input.libraryId, d.hardwareId, true, userId)).templateId
			}
			await log(d.id, userId, 'cambió la plantilla', templateId)
		},

		// ---------- Bloquear ----------
		async block(userId: string, username: string) {
			const other = await findUser(db, username)
			if (!other) throw NotFound('Usuario')
			if (other.id === userId) throw new AppError(422, 'cannot_block', 'No puedes bloquearte')
			await db.insert(blocks).values({ userId, blockedId: other.id }).onConflictDoNothing()
			// se corta todo lo que los unía, en los dos sentidos
			const uninvite = (mine: string, theirs: string) =>
				db
					.delete(m)
					.where(
						and(
							eq(m.userId, theirs),
							sql`exists(select 1 from ${displays} where ${displays.id} = ${m.displayId} and ${displays.ownerId} = ${mine})`,
						),
					)
			await uninvite(userId, other.id)
			await uninvite(other.id, userId)
			for (const [mine, theirs] of [
				[userId, other.id],
				[other.id, userId],
			] as const)
				await db
					.delete(roomMembers)
					.where(
						and(
							eq(roomMembers.userId, theirs),
							sql`exists(select 1 from ${rooms} where ${rooms.id} = ${roomMembers.roomId} and ${rooms.ownerId} = ${mine})`,
						),
					)
		},

		async unblock(userId: string, blockedId: string) {
			await db.delete(blocks).where(and(eq(blocks.userId, userId), eq(blocks.blockedId, blockedId)))
		},
	}
}
export type Sharing = ReturnType<typeof makeSharing>
