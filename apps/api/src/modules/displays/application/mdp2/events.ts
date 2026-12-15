import {
	CmdMessage,
	EVENT_NAME,
	LIMITS,
	VAR_NAME,
	type AlertMessage,
	type ClientMessage,
	type EventsQuery,
	type Scalar,
} from '@atekos/shared/v2'
import { z } from 'zod'
import { Conflict, Unprocessable } from '../../../../shared/errors'
import type { Actor } from '../../../devices/domain/policy'
import type { DisplayDeviceState, DisplayEventHooks, DisplayRecord, UiPublisher } from '../../domain/ports'
import { findV2, type DisplayDeps } from '../access'
import { invalid, issue } from './issues'
import { parseVars, varsOptions } from './vars'

export const MAX_EVENTS_PER_DAY = 1000
const MAX_EVENT_BYTES = 1024

type User = Exclude<Actor, { kind: 'anonymous' }>
type DeviceMessage = Extract<ClientMessage, { type: 'event' }>

const offline = () => Conflict('La pantalla no está conectada', 'device_offline')

const EventInput = z.object({ name: z.string().regex(EVENT_NAME), v: z.unknown().optional() })

// Servidor → pantalla: dispara sus reglas `on:event`. No se encola: sin conexión es un error, no una pérdida muda.
export class SendEvent {
	constructor(private readonly deps: Pick<DisplayDeps, 'repo' | 'presence' | 'outbox'>) {}

	async execute(actor: Actor, hardwareId: string, body: unknown) {
		const d = await findV2(this.deps.repo, actor, hardwareId)
		const r = EventInput.safeParse(body)
		if (!r.success)
			throw invalid('invalid_event', 'Evento inválido', [
				issue('bad_value', 'Se espera {name, v?}', `name cumple ${EVENT_NAME.source}`, '/name'),
			])
		const parsed = r.data.v === undefined ? undefined : parseVars(r.data.v, await varsOptions(this.deps.repo, d))
		// las constantes mandan también aquí
		const v =
			parsed &&
			Object.fromEntries(
				Object.entries(parsed).map(([k, x]) => [k, Object.hasOwn(d.constants, k) ? d.constants[k]! : x]),
			)
		if (!(await this.deps.presence.isOnline(d.id))) throw offline()
		await this.deps.outbox.publish(d.id, { kind: 'event', name: r.data.name, v })
	}
}

export class SendCmd {
	constructor(private readonly deps: Pick<DisplayDeps, 'repo' | 'presence' | 'outbox' | 'eventLog'>) {}

	async execute(actor: User, hardwareId: string, body: unknown) {
		const d = await findV2(this.deps.repo, actor, hardwareId)
		const r = CmdMessage.safeParse({ ...(body as object), type: 'cmd' })
		if (!r.success) throw Unprocessable('command_not_allowed', 'Comando no permitido', r.error.issues)
		if (!(await this.deps.presence.isOnline(d.id))) throw offline()
		await this.deps.eventLog.appendCommand({
			displayId: d.id,
			ownerId: d.ownerId,
			command: r.data,
			actor: { kind: actor.kind, id: actor.kind === 'user' ? actor.userId : actor.tokenId },
		})
		await this.deps.outbox.publish(d.id, { kind: 'cmd', cmd: r.data })
	}
}

export class ListDeviceEvents {
	constructor(private readonly deps: Pick<DisplayDeps, 'repo' | 'eventLog'>) {}

	// `kind`: sin él, solo eventos (como siempre); `alert` y `all` (mezclados, más reciente primero) añaden `kind`.
	async execute(actor: Actor, hardwareId: string, limit: number, kind: EventsQuery['kind'] = 'event') {
		const d = await findV2(this.deps.repo, actor, hardwareId)
		const { eventLog } = this.deps
		const events = kind === 'alert' ? [] : await eventLog.listDeviceEvents(d.id, limit)
		const alerts = kind === 'event' ? [] : await eventLog.listDeviceAlerts(d.id, limit)
		const plain = events.map(({ data, ...e }) => ({ ...e, data: Object.fromEntries(data) }))
		if (kind === 'event') return plain
		const as = alerts.map(({ data, ...a }) => ({ kind: 'alert' as const, ...a, data: Object.fromEntries(data) }))
		if (kind === 'alert') return as
		return [...plain.map((e) => ({ kind: 'event' as const, ...e })), ...as]
			.sort((a, b) => b.ts.localeCompare(a.ts))
			.slice(0, limit)
	}
}

// Pares [clave, valor] con claves de variable y como mucho 1 KB: lo que no cabe se descarta.
export function toPairs(data: Record<string, Scalar>) {
	const out: [string, Scalar][] = []
	for (const [k, v] of Object.entries(data).slice(0, LIMITS.eventData)) {
		if (!VAR_NAME.test(k)) continue
		if (Buffer.byteLength(JSON.stringify([...out, [k, v]])) > MAX_EVENT_BYTES) continue
		out.push([k, v])
	}
	return out
}

// `event` de la pantalla: dedupe por (boot, id), guardar y enganche de webhooks. El `ack` lo manda quien llama,
// siempre que esto no lance (así un fallo al guardar hace que la pantalla reintente).
export class ReceiveEvent {
	constructor(
		private readonly deps: Pick<DisplayDeps, 'eventLog'> & {
			state: DisplayDeviceState
			hooks: DisplayEventHooks
			ui?: UiPublisher
		},
	) {}

	async execute(d: DisplayRecord, boot: number, m: DeviceMessage) {
		const { state, eventLog, hooks, ui } = this.deps
		if (await state.isDuplicate(d.id, boot, m.id)) return
		if (await state.takeEventSlot(d.id, MAX_EVENTS_PER_DAY)) {
			const event = { name: m.name, data: toPairs(m.data), id: m.id, boot }
			await eventLog.appendDeviceEvent({ displayId: d.id, ownerId: d.ownerId, ...event })
			await ui
				?.publish(d.ownerId, {
					type: 'event',
					data: { displayId: d.id, name: m.name, data: Object.fromEntries(event.data), at: new Date().toISOString(), id: m.id },
				})
				.catch(() => {}) // el panel no puede impedir el ack
			hooks.dispatch(d, event)
		}
		await state.markEvent(d.id, boot, m.id)
	}
}

// `alert` de la pantalla (§5.1): mismo contador, dedupe y `ack` que un `event`; además de guardarse sale por SSE y
// dispara las acciones `alert:<code>` y `alert:*`.
export class ReceiveAlert {
	constructor(
		private readonly deps: Pick<DisplayDeps, 'eventLog'> & {
			state: DisplayDeviceState
			hooks: DisplayEventHooks
			ui?: UiPublisher
		},
	) {}

	async execute(d: DisplayRecord, boot: number, m: AlertMessage) {
		const { state, eventLog, hooks, ui } = this.deps
		if (await state.isDuplicate(d.id, boot, m.id)) return
		if (await state.takeEventSlot(d.id, MAX_EVENTS_PER_DAY)) {
			const data = toPairs(m.data)
			await eventLog.appendDeviceAlert({
				displayId: d.id,
				ownerId: d.ownerId,
				id: m.id,
				boot,
				code: m.code,
				level: m.level,
				msg: m.msg,
				data,
			})
			await ui
				?.publish(d.ownerId, {
					type: 'alert',
					data: {
						displayId: d.id,
						code: m.code,
						level: m.level,
						msg: m.msg,
						...(data.length && { data: Object.fromEntries(data) }),
						at: new Date().toISOString(),
					},
				})
				.catch(() => {})
			// para {{data.x}}: los datos de la alerta y, además, su code, level y msg
			hooks.dispatch(d, {
				name: `alert:${m.code}`,
				data: [...data, ['code', m.code], ['level', m.level], ['msg', m.msg]],
				id: m.id,
				boot,
			})
		}
		await state.markEvent(d.id, boot, m.id)
	}
}
