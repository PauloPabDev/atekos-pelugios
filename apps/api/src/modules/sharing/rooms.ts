// Salas de chat: enlazan pantallas. Un mensaje se guarda una vez y sale en la de cada participante. Entrar en una sala
// no da permiso para ver ni tocar la pantalla de nadie.
import { and, asc, count, desc, eq, gte, lt } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { Logger } from 'pino'
import { DisplayHardwareId, MAX_MEMBERS, type Room, type RoomDetail } from '@atekos/shared'
import { TEXT_MAX_BYTES } from '@atekos/shared/v2'
import { roomMembers as m, roomMessages as msg, rooms, users } from '../../db/schema'
import { AppError, Conflict, NotFound } from '../../shared/errors'
import { findV2 } from '../displays/application/access'
import type { SendEvent } from '../displays/application/mdp2/events'
import { quotaExceeded } from '../displays/application/mdp2/issues'
import type { SetVars } from '../displays/application/mdp2/vars'
import type { DisplayRepository } from '../displays/domain/ports'
import { blocked, cannotInvite, expired, findUser } from './sharing'

export const CHAT_LINES = 4 // chat1 (la más antigua) … chat4
export const MAX_ROOMS = 10

/** Recorta por caracteres enteros hasta `max` bytes de UTF-8. */
export function clip(text: string, max: number) {
	let out = ''
	for (const ch of text) {
		if (Buffer.byteLength(out + ch) > max) break
		out += ch
	}
	return out
}

type Deps = { db: NodePgDatabase; repo: DisplayRepository; setVars: SetVars; sendEvent: SendEvent; logger: Logger }

export function makeRooms({ db, repo, setVars, sendEvent, logger }: Deps) {
	const one = (roomId: string, userId: string) => and(eq(m.roomId, roomId), eq(m.userId, userId))

	async function seat(userId: string, roomId: string) {
		const [row] = await db
			.select({ room: rooms, seat: m, owner: users.username })
			.from(m)
			.innerJoin(rooms, eq(rooms.id, m.roomId))
			.innerJoin(users, eq(users.id, rooms.ownerId))
			.where(one(roomId, userId))
		if (!row) throw NotFound('Sala')
		return row
	}

	async function inside(userId: string, roomId: string) {
		const row = await seat(userId, roomId)
		if (row.seat.status !== 'active') throw NotFound('Sala')
		return row
	}

	const history = (roomId: string, limit: number) =>
		db
			.select({ row: msg, author: users.username })
			.from(msg)
			.innerJoin(users, eq(users.id, msg.userId))
			.where(and(eq(msg.roomId, roomId), gte(msg.createdAt, expired())))
			.orderBy(desc(msg.createdAt))
			.limit(limit)
			.then((rows) => rows.reverse())

	// shortcut: dos mensajes a la vez pueden dejar en la placa las líneas del anterior hasta el siguiente;
	// poner la entrega en cola por sala si llega a notarse
	// Las últimas líneas en variables de cada pantalla y el evento `mensaje`. Si una falla, las demás siguen.
	async function deliver(roomId: string) {
		const lines = (await history(roomId, CHAT_LINES)).map((l) => clip(`${l.author}: ${l.row.body}`, TEXT_MAX_BYTES))
		const vars = Object.fromEntries(
			Array.from({ length: CHAT_LINES }, (_, i) => [`chat${i + 1}`, lines[i - (CHAT_LINES - lines.length)] ?? '']),
		)
		const seats = await db
			.select()
			.from(m)
			.where(and(eq(m.roomId, roomId), eq(m.status, 'active')))
		for (const s of seats) {
			const d = s.displayId && (await repo.findById(s.displayId))
			// la pantalla tiene que seguir siendo de quien la puso
			if (!d || d.ownerId !== s.userId) continue
			const owner = { kind: 'user' as const, userId: d.ownerId }
			try {
				await setVars.execute(owner, d.hardwareId, vars, 'merge')
				await sendEvent.execute(owner, d.hardwareId, { name: 'mensaje' })
			} catch (err) {
				// desconectada: las variables ya quedaron guardadas y las recibirá al volver
				if (!(err instanceof AppError && err.code === 'device_offline'))
					logger.warn({ err, displayId: d.id }, 'mensaje de sala no entregado')
			}
		}
	}

	return {
		async list(userId: string): Promise<Room[]> {
			const rows = await db
				.select({ id: rooms.id, name: rooms.name, owner: users.username, status: m.status })
				.from(m)
				.innerJoin(rooms, eq(rooms.id, m.roomId))
				.innerJoin(users, eq(users.id, rooms.ownerId))
				.where(eq(m.userId, userId))
				.orderBy(asc(rooms.createdAt))
			return rows
		},

		async create(userId: string, name: string) {
			return db.transaction(async (tx) => {
				await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update')
				const [used] = await tx.select({ n: count() }).from(rooms).where(eq(rooms.ownerId, userId))
				if (used!.n >= MAX_ROOMS) throw quotaExceeded(`Máximo ${MAX_ROOMS} salas propias`, 'Borra una')
				const [room] = await tx.insert(rooms).values({ ownerId: userId, name }).returning({ id: rooms.id })
				await tx.insert(m).values({ roomId: room!.id, userId, status: 'active' })
				return room!
			})
		},

		async get(userId: string, roomId: string): Promise<RoomDetail> {
			const { room, seat: mine, owner } = await seat(userId, roomId)
			const members = await db
				.select({ userId: m.userId, username: users.username, status: m.status, displayId: m.displayId })
				.from(m)
				.innerJoin(users, eq(users.id, m.userId))
				.where(eq(m.roomId, roomId))
			const screen = mine.displayId ? await repo.findById(mine.displayId) : null
			// sin aceptar se ve quién hay, no lo que se dijo
			const messages = mine.status === 'active' ? await history(roomId, 50) : []
			return {
				id: room.id,
				name: room.name,
				owner,
				isOwner: room.ownerId === userId,
				status: mine.status,
				screen: screen?.name ?? null,
				members: members.map(({ displayId, ...x }) => ({ ...x, hasScreen: !!displayId })),
				messages: messages.map(({ row, author }) => ({
					id: row.id,
					author,
					text: row.body,
					at: row.createdAt.toISOString(),
					mine: row.userId === userId,
				})),
			}
		},

		async invite(userId: string, roomId: string, username: string) {
			const { room } = await inside(userId, roomId)
			if (room.ownerId !== userId) throw NotFound('Sala')
			const guest = await findUser(db, username)
			if (!guest) throw NotFound('Usuario')
			if (guest.id === userId || (await blocked(db, userId, guest.id))) throw cannotInvite()
			await db.transaction(async (tx) => {
				await tx.select({ id: rooms.id }).from(rooms).where(eq(rooms.id, roomId)).for('update')
				const [there] = await tx.select().from(m).where(one(roomId, guest.id))
				if (there) throw Conflict('Esa persona ya está en la sala o invitada')
				const [used] = await tx.select({ n: count() }).from(m).where(eq(m.roomId, roomId))
				if (used!.n > MAX_MEMBERS) throw quotaExceeded(`Máximo ${MAX_MEMBERS} invitados por sala`, 'Quita a alguien')
				await tx.insert(m).values({ roomId, userId: guest.id })
			})
		},

		// Aceptar la invitación o cambiar de pantalla; sin `deviceId`, participa solo desde la web
		async join(userId: string, roomId: string, deviceId?: string) {
			await seat(userId, roomId)
			let displayId: string | null = null
			if (deviceId) {
				const id = DisplayHardwareId.safeParse(deviceId)
				if (!id.success) throw NotFound('Pantalla')
				displayId = (await findV2(repo, { kind: 'user', userId }, id.data)).id
			}
			await db.update(m).set({ status: 'active', displayId }).where(one(roomId, userId))
		},

		// Salir o rechazar; el dueño además puede sacar a otros, y si sale él la sala se borra
		async leave(userId: string, roomId: string, target = userId) {
			const { room } = await seat(userId, roomId)
			if (target !== userId && room.ownerId !== userId) throw NotFound('Sala')
			if (target === room.ownerId) await db.delete(rooms).where(eq(rooms.id, roomId))
			else await db.delete(m).where(one(roomId, target))
		},

		async post(userId: string, roomId: string, text: string) {
			await inside(userId, roomId)
			await db.delete(msg).where(lt(msg.createdAt, expired()))
			await db.insert(msg).values({ roomId, userId, body: text })
			await deliver(roomId)
		},
	}
}
