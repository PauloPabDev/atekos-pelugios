import type { Request, RequestHandler } from 'express'
import type { RedisClientType as Redis } from 'redis'
import { TooManyRequests } from './errors'

// Ventana fija por clave: un contador en Redis que caduca con la ventana. false si ya se pasó de `max`.
export async function hit(redis: Redis, name: string, key: string, windowSec: number, max: number) {
	const k = `rl:${name}:${key}:${Math.floor(Date.now() / 1000 / windowSec)}`
	const n = await redis.incr(k)
	if (n === 1) await redis.expire(k, windowSec)
	return n <= max
}

export const rateLimit =
	(redis: Redis, o: { name: string; windowSec: number; max: number; key: (r: Request) => string }): RequestHandler =>
	async (req, _res, next) => {
		if (!(await hit(redis, o.name, o.key(req), o.windowSec, o.max))) throw TooManyRequests()
		next()
	}
