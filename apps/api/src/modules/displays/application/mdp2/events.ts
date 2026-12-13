import { CmdMessage, EVENT_NAME, LIMITS, VAR_NAME, type ClientMessage, type Scalar } from '@atekos/shared/v2'
import { z } from 'zod'
import { Conflict, Unprocessable } from '../../../../shared/errors'
import type { Actor } from '../../../devices/domain/policy'
import type { DisplayDeviceState, DisplayEventHooks, DisplayRecord } from '../../domain/ports'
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

	async execute(actor: Actor, hardwareId: string, limit: number) {
		const d = await findV2(this.deps.repo, actor, hardwareId)
		const events = await this.deps.eventLog.listDeviceEvents(d.id, limit)
		return events.map(({ data, ...e }) => ({ ...e, data: Object.fromEntries(data) }))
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
		private readonly deps: Pick<DisplayDeps, 'eventLog'> & { state: DisplayDeviceState; hooks: DisplayEventHooks },
	) {}

	async execute(d: DisplayRecord, boot: number, m: DeviceMessage) {
		const { state, eventLog, hooks } = this.deps
		if (await state.isDuplicate(d.id, boot, m.id)) return
		if (await state.takeEventSlot(d.id, MAX_EVENTS_PER_DAY)) {
			const event = { name: m.name, data: toPairs(m.data), id: m.id, boot }
			await eventLog.appendDeviceEvent({ displayId: d.id, ownerId: d.ownerId, ...event })
			hooks.dispatch(d, event)
		}
		await state.markEvent(d.id, boot, m.id)
	}
}
