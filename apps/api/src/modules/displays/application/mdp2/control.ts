// Control desde el panel / MCP (SPEC 2.4 §6): pulsaciones simuladas y formateo remoto. Solo con firmware 2.4 (caps.ext ≥ 2).
import { ButtonInput, ResetInput, type PressCmd, type ResetCmd } from '@atekos/shared/v2'
import type { RedisClientType as Redis } from 'redis'
import type { Logger } from 'pino'
import { Conflict, TooManyRequests, Unprocessable } from '../../../../shared/errors'
import { hit } from '../../../../shared/rate-limit'
import type { Actor } from '../../../devices/domain/policy'
import type { DisplayRecord, Mdp2Info } from '../../domain/ports'
import { findV2, type DisplayDeps } from '../access'
import type { DeleteDisplay } from '../delete-display'
import { invalid, issue } from './issues'

const PRESSES_PER_SEC = 10
const HARD_RESET_GRACE_MS = 10_000

type Deps = Pick<DisplayDeps, 'repo' | 'presence' | 'outbox' | 'eventLog'> & { redis: Redis }

async function ready(deps: Deps, actor: Actor, hardwareId: string) {
	const d = await findV2(deps.repo, actor, hardwareId)
	if (!(await deps.presence.isOnline(d.id))) throw Conflict('La pantalla no está conectada', 'offline')
	const ext = (d.info as Mdp2Info | null)?.caps?.ext ?? 0
	if (ext < 2)
		throw Unprocessable('unsupported_by_device', 'Esta pantalla necesita el firmware 2.4 para eso', [
			issue('unsupported_by_device', 'La placa no soporta esta orden (caps.ext < 2)', 'Actualiza su firmware'),
		])
	return d
}

async function send(deps: Deps, actor: Actor, d: DisplayRecord, cmd: PressCmd | ResetCmd) {
	if (actor.kind === 'anonymous') return
	await deps.eventLog.appendCommand({
		displayId: d.id,
		ownerId: d.ownerId,
		command: cmd,
		actor: { kind: actor.kind, id: actor.kind === 'user' ? actor.userId : actor.tokenId },
	})
	await deps.outbox.publish(d.id, { kind: 'cmd', cmd })
}

const body = <T>(r: { success: true; data: T } | { success: false; error: { message: string } }, hint: string) => {
	if (!r.success) throw invalid('invalid_command', 'Orden inválida', [issue('bad_value', r.error.message, hint)])
	return r.data
}

export class PressButton {
	constructor(private readonly deps: Deps) {}

	// La placa la inyecta como una pulsación física; no cuenta como «pulsa para despertar» ni abre el portal.
	async execute(actor: Actor, hardwareId: string, input: unknown) {
		const { button, press } = body(ButtonInput.safeParse(input ?? {}), 'Se espera { button?: 0-15, press: "short"|"long" }')
		const d = await ready(this.deps, actor, hardwareId)
		if (!(await hit(this.deps.redis, 'press', d.id, 1, PRESSES_PER_SEC))) throw TooManyRequests()
		await send(this.deps, actor, d, { type: 'cmd', op: 'press', btn: button, kind: press })
	}
}

export class ResetDisplay {
	constructor(private readonly deps: Deps & { unlink: DeleteDisplay; logger: Logger }) {}

	// `hard` además desvincula: la placa avisa con `POST /enroll/release` y, si no llega en 10 s, lo hace el servidor.
	async execute(actor: Actor, hardwareId: string, input: unknown) {
		const { mode } = body(ResetInput.safeParse(input), 'Se espera { mode: "soft"|"hard" }')
		const d = await ready(this.deps, actor, hardwareId)
		await send(this.deps, actor, d, { type: 'cmd', op: 'reset', mode })
		if (mode === 'hard')
			setTimeout(() => {
				this.deps.repo
					.findById(d.id)
					.then((still) => still && this.deps.unlink.unlink(still))
					.catch((err) => this.deps.logger.error({ err }, 'no se pudo desvincular tras el formateo duro'))
			}, HARD_RESET_GRACE_MS).unref()
	}
}
