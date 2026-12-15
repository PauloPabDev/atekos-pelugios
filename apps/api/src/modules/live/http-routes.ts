import { Router } from 'express'
import type { Container } from '../../container'
import { requireUser } from '../../shared/auth'

// GET /api/v1/stream: el SSE del panel (SPEC 2.4 §7).
export function liveRoutes(c: Container) {
	const r = Router()
	r.get('/stream', async (req, res) => {
		const user = requireUser(req.actor)
		await c.live.connect(user.userId, res, (fn) => res.on('close', fn))
	})
	return r
}
