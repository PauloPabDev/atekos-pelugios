import { Router, type Request } from 'express'
import { ClaimInput } from '@atekos/shared/v2'
import type { Container } from '../../container'
import { requireUser } from '../../shared/auth'
import { AppError, Unauthorized } from '../../shared/errors'
import { rateLimit } from '../../shared/rate-limit'

const baseOf = (c: Container, req: Request) => c.env.PUBLIC_URL ?? `${req.protocol}://${req.get('host')}`

// La placa: sin sesión. Va montada ANTES de `authenticate`, que rechazaría su Bearer (no es un token de API).
export function enrollRoutes(c: Container) {
	const r = Router()
	r.post('/', async (req, res) => {
		res.json(await c.enrollment.enroll(req.body, `${req.ip}`, baseOf(c, req)))
	})
	r.get('/poll', async (req, res) => {
		const auth = req.headers.authorization
		if (!auth?.startsWith('Bearer ')) throw Unauthorized()
		try {
			res.json(await c.enrollment.poll(auth.slice(7), baseOf(c, req)))
		} catch (err) {
			// 410 { state: 'expired' } (SPEC §3.1): la placa pide otro enroll
			if (err instanceof AppError && err.status === 410) return void res.status(410).json({ state: 'expired' })
			throw err
		}
	})
	r.post('/release', rateLimit(c.redis, { name: 'enroll-release', windowSec: 60, max: 10, key: (q) => `${q.ip}` }), async (req, res) => {
		await c.enrollment.release(req.headers.authorization)
		res.status(204).end()
	})
	return r
}

// La web: con la sesión del usuario (GET también sin ella).
export function claimRoutes(c: Container) {
	const r = Router()
	r.get('/:code', rateLimit(c.redis, { name: 'claim-info', windowSec: 60, max: 60, key: (q) => `${q.ip}` }), async (req, res) => {
		res.json(await c.enrollment.info(String(req.params.code), req.actor.kind === 'user' ? req.actor.userId : undefined))
	})
	r.post('/:code', rateLimit(c.redis, { name: 'claim', windowSec: 60, max: 20, key: (q) => `${q.ip}` }), async (req, res) => {
		const user = requireUser(req.actor)
		const { name } = ClaimInput.parse(req.body ?? {})
		res.status(201).json(await c.enrollment.claim(String(req.params.code), user.userId, name))
	})
	return r
}
