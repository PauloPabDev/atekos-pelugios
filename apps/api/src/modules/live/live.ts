import type { Response } from 'express'
import { and, eq, inArray } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { Logger } from 'pino'
import type { LiveDisplay, StreamEvent } from '@atekos/shared/v2'
import { displayMembers, displays, displayTemplates } from '../../db/schema'
import type { DisplayPresence, DisplayRecord, DisplayRepository, Mdp2Info } from '../displays/domain/ports'

const KEEPALIVE_MS = 15_000
const MAX_STREAMS_PER_USER = 10 // por instancia: el más antiguo se cierra
const MAX_BUFFERED = 1024 * 1024
// Lo que ve un invitado de una pantalla compartida: presencia y plantilla, no los eventos ni las alertas del dueño.
const GUEST_EVENTS = new Set<StreamEvent['type']>(['presence', 'template', 'vars', 'deleted'])

type Client = { userId: string; res: Response; shared: Set<string>; ka: NodeJS.Timeout }
type Deps = { db: NodePgDatabase; repo: DisplayRepository; presence: DisplayPresence; logger: Logger }

// GET /api/v1/stream (SPEC 2.4 §7): un flujo SSE por usuario con todo lo de sus pantallas.
export function makeLive({ db, repo, presence, logger }: Deps) {
	const byOwner = new Map<string, Set<Client>>() // ownerId → clientes que escuchan ese canal
	const byUser = new Map<string, Client[]>()

	async function revs(ids: string[]) {
		if (!ids.length) return new Map<string, { templateId: string; rev: string | null }>()
		const rows = await db
			.select({ id: displays.id, templateId: displayTemplates.templateId, rev: displayTemplates.rev })
			.from(displays)
			.innerJoin(
				displayTemplates,
				and(eq(displayTemplates.displayId, displays.id), eq(displayTemplates.templateId, displays.activeTemplateId)),
			)
			.where(inArray(displays.id, ids))
		return new Map(rows.map((r) => [r.id, r]))
	}

	async function liveDisplays(list: DisplayRecord[]): Promise<LiveDisplay[]> {
		const active = await revs(list.map((d) => d.id))
		return Promise.all(
			list.map(async (d): Promise<LiveDisplay> => {
				const online = await presence.isOnline(d.id)
				const since = online ? await presence.since(d.id) : null
				const info = d.info as Partial<Mdp2Info> | null
				const t = active.get(d.id)
				return {
					id: d.id,
					hardwareId: d.hardwareId,
					name: d.name,
					online,
					lastSeenAt: d.lastSeenAt,
					...(since && { connectedSince: since }),
					...(info?.fw && { fw: info.fw }),
					...(typeof info?.rssi === 'number' && { rssi: info.rssi }),
					...(t?.rev && { rev: t.rev }),
					...(t && { templateId: t.templateId }),
				}
			}),
		)
	}

	// Las pantallas de otros que este usuario puede ver (invitado activo y sin pausa).
	async function sharedWith(userId: string) {
		const rows = await db
			.select({ id: displayMembers.displayId })
			.from(displayMembers)
			.innerJoin(displays, eq(displays.id, displayMembers.displayId))
			.where(and(eq(displayMembers.userId, userId), eq(displayMembers.status, 'active'), eq(displays.sharingPaused, false)))
		const found = await Promise.all(rows.map((r) => repo.findById(r.id)))
		return found.filter((d): d is DisplayRecord => !!d && d.protocol === 2)
	}

	const write = (c: Client, event: StreamEvent) => {
		if (c.res.writableLength > MAX_BUFFERED) return drop(c)
		c.res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`)
	}

	function drop(c: Client) {
		clearInterval(c.ka)
		c.res.end()
		for (const set of byOwner.values()) set.delete(c)
		const mine = (byUser.get(c.userId) ?? []).filter((x) => x !== c)
		if (mine.length) byUser.set(c.userId, mine)
		else byUser.delete(c.userId)
	}

	return {
		/** Un mensaje del canal de `ownerId`: a sus clientes y, filtrado, a los invitados de esa pantalla. */
		dispatch(ownerId: string, event: StreamEvent) {
			for (const c of byOwner.get(ownerId) ?? []) {
				if (c.userId === ownerId) write(c, event)
				else if (GUEST_EVENTS.has(event.type) && 'displayId' in event.data && c.shared.has(event.data.displayId))
					write(c, event)
			}
		},

		async connect(userId: string, res: Response, onClose: (fn: () => void) => void) {
			res.status(200).set({
				'Content-Type': 'text/event-stream; charset=utf-8',
				'Cache-Control': 'no-store',
				Connection: 'keep-alive',
				'X-Accel-Buffering': 'no', // nginx/traefik no deben acumular el flujo
			})
			res.flushHeaders()
			const guest = await sharedWith(userId)
			const c: Client = { userId, res, shared: new Set(guest.map((d) => d.id)), ka: setInterval(() => res.write(':ka\n\nevent: ping\ndata: {}\n\n'), KEEPALIVE_MS) }
			// se registra antes del snapshot: lo que ocurra mientras se arma no se pierde
			const owners = new Set([userId, ...guest.map((d) => d.ownerId)])
			for (const o of owners) {
				if (!byOwner.has(o)) byOwner.set(o, new Set())
				byOwner.get(o)!.add(c)
			}
			const mine = [...(byUser.get(userId) ?? []), c]
			byUser.set(userId, mine)
			if (mine.length > MAX_STREAMS_PER_USER) drop(mine[0]!)
			onClose(() => drop(c))
			try {
				res.write('retry: 3000\n\n')
				write(c, { type: 'snapshot', data: { displays: await liveDisplays([...(await repo.listByOwner(userId)), ...guest]) } })
			} catch (err) {
				logger.error({ err }, 'no se pudo armar el snapshot')
				drop(c)
			}
		},

		close() {
			for (const mine of [...byUser.values()]) for (const c of mine) drop(c)
		},
	}
}
export type Live = ReturnType<typeof makeLive>

/**
 * Publica `template` y `vars` cuando alguien avisa a la placa (resync / vars): un único punto, sea quien sea el que
 * cambió la pantalla (REST, MCP, programas, invitados).
 */
export function announcing(
	outbox: import('../displays/domain/ports').DisplayOutbox,
	deps: { db: NodePgDatabase; repo: DisplayRepository; ui: import('../displays/domain/ports').UiPublisher; logger: Logger },
): import('../displays/domain/ports').DisplayOutbox {
	const { db, repo, ui, logger } = deps
	async function announce(displayId: string, m: { kind: 'resync' } | { kind: 'vars'; keys: string[] | null }) {
		const d = await repo.findById(displayId)
		if (!d) return
		if (m.kind === 'vars') return ui.publish(d.ownerId, { type: 'vars', data: { displayId, keys: m.keys } })
		const [t] = await db
			.select({ rev: displayTemplates.rev })
			.from(displayTemplates)
			.where(and(eq(displayTemplates.displayId, displayId), eq(displayTemplates.templateId, d.activeTemplateId)))
		if (t?.rev) await ui.publish(d.ownerId, { type: 'template', data: { displayId, templateId: d.activeTemplateId, rev: t.rev } })
	}
	return {
		subscribe: (fn) => outbox.subscribe(fn),
		async publish(displayId, m) {
			await outbox.publish(displayId, m)
			if ('kind' in m && (m.kind === 'resync' || m.kind === 'vars'))
				announce(displayId, m).catch((err) => logger.warn({ err }, 'no se pudo avisar al panel'))
		},
	}
}
