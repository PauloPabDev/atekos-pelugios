import type { RedisClientType as Redis } from 'redis'
import type { DisplayPresence } from '../domain/ports'

// ping cada 15 s y plazo de pong de 10 s: una conexión viva se renueva siempre antes de caducar (y una muerta se cierra a los 25 s)
const CONN_TTL_MS = 40_000
const KEY_TTL_SEC = 120
const key = (displayId: string) => `dpres:${displayId}`
const sinceKey = (displayId: string) => `dsince:${displayId}`

// ZSET de DISENO §2: miembro = connId, score = expiración en ms. Online = algún score en el futuro.
export const makeRedisDisplayPresence = (redis: Redis): DisplayPresence => {
	const add = async (displayId: string, connId: string) => {
		const now = Date.now()
		await redis
			.multi()
			.zAdd(key(displayId), { score: now + CONN_TTL_MS, value: connId })
			.zRemRangeByScore(key(displayId), '-inf', now) // las de instancias caídas que nunca hicieron remove
			.expire(key(displayId), KEY_TTL_SEC)
			.exec()
	}
	return {
		async add(displayId, connId) {
			await add(displayId, connId)
			await redis.set(sinceKey(displayId), new Date().toISOString(), { EX: 86_400 })
		},
		renew: add,
		async remove(displayId, connId) {
			await redis.zRem(key(displayId), connId)
		},
		since: (displayId) => redis.get(sinceKey(displayId)),
		async isOnline(displayId) {
			return (await redis.zCount(key(displayId), Date.now(), '+inf')) > 0
		},
	}
}
