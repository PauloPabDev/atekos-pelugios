import { setTimeout as sleep } from 'node:timers/promises'
import type { RedisClientType as Redis } from 'redis'
import { hit } from '../../../../shared/rate-limit'
import type { Actor } from '../../../devices/domain/policy'
import type { DisplayDeviceState, Mdp2Info } from '../../domain/ports'
import { findV2, type DisplayDeps } from '../access'

const ASK_EVERY_SEC = 2

type Deps = Pick<DisplayDeps, 'repo' | 'presence' | 'outbox'> & { state: DisplayDeviceState; redis: Redis }

// El último `state` de la pantalla. De paso se le pide otro (como mucho uno cada 2 s, y solo si sabe contestar);
// con `waitMs` se espera a que llegue.
export class GetDisplayState {
	constructor(private readonly deps: Deps) {}

	async execute(actor: Actor, hardwareId: string, waitMs = 0) {
		const { repo, presence, outbox, state, redis } = this.deps
		const d = await findV2(repo, actor, hardwareId)
		const online = await presence.isOnline(d.id)
		const before = await state.lastState(d.id)
		const asked =
			online &&
			((d.info as Mdp2Info | null)?.caps.ext ?? 0) >= 1 &&
			(await hit(redis, 'mdp2-state', d.id, ASK_EVERY_SEC, 1))
		if (asked) await outbox.publish(d.id, { kind: 'cmd', cmd: { type: 'cmd', op: 'state' } })
		let last = before
		for (let waited = 0; asked && waited < waitMs && last?.at === before?.at; waited += 100) {
			await sleep(100)
			last = await state.lastState(d.id)
		}
		// `fresh`: la pantalla contestó a esta petición; sin eso, `state` puede ser de antes del último cambio
		return { online, state: last?.state ?? null, at: last?.at ?? null, fresh: asked && last?.at !== before?.at }
	}
}
