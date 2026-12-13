import type { StateMessage } from '@atekos/shared/v2'
import type { RedisClientType as Redis } from 'redis'
import type { DisplayDeviceState } from '../domain/ports'

const key = (displayId: string) => `mdp2:${displayId}`
const DAY_SEC = 86_400

// Un hash por pantalla (`boot`, `last`, `gen`, `state`, `stateAt`), sin caducidad (se borra con la pantalla) y sin una clave por evento.
export const makeRedisDisplayState = (redis: Redis): DisplayDeviceState => ({
	nextGeneration: (displayId) => redis.hIncrBy(key(displayId), 'gen', 1),
	async isDuplicate(displayId, boot, eventId) {
		const [b, last] = await redis.hmGet(key(displayId), ['boot', 'last'])
		return b === String(boot) && eventId <= Number(last)
	},
	async markEvent(displayId, boot, eventId) {
		await redis.hSet(key(displayId), { boot, last: eventId })
	},
	async saveState(displayId, state) {
		await redis.hSet(key(displayId), { state: JSON.stringify(state), stateAt: new Date().toISOString() })
	},
	async lastState(displayId) {
		const [state, at] = await redis.hmGet(key(displayId), ['state', 'stateAt'])
		return state && at ? { state: JSON.parse(state) as StateMessage, at } : null
	},
	async takeEventSlot(displayId, max) {
		const k = `mdp2ev:${displayId}:${Math.floor(Date.now() / 1000 / DAY_SEC)}`
		const n = await redis.incr(k)
		if (n === 1) await redis.expire(k, DAY_SEC)
		return n <= max
	},
})
