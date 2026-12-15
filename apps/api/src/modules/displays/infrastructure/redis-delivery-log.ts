import type { RedisClientType as Redis } from 'redis'
import type { ActionDelivery } from '@atekos/shared/v2'
import type { DeliveryLog } from '../domain/ports'

const KEEP = 20
const TTL_SEC = 30 * 86_400
const key = (displayId: string) => `mdp2:deliveries:${displayId}`

// Las últimas 20 entregas por pantalla, en una lista de Redis (la más reciente primero).
export const makeRedisDeliveryLog = (redis: Redis): DeliveryLog => ({
	async record(displayId, delivery) {
		await redis.multi().lPush(key(displayId), JSON.stringify(delivery)).lTrim(key(displayId), 0, KEEP - 1).expire(key(displayId), TTL_SEC).exec()
	},
	async list(displayId) {
		return (await redis.lRange(key(displayId), 0, KEEP - 1)).map((s) => JSON.parse(s) as ActionDelivery)
	},
})
