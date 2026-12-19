import { Router, type RequestHandler } from 'express'
import { parseCookie } from 'cookie'
import { DeleteAccountInput, LoginInput, RegisterInput } from '@atekos/shared'
import type { Env } from '../../../config/env'
import type { Container } from '../../../container'
import { requireActor, requireUser } from '../../../shared/auth'
import { TooManyRequests } from '../../../shared/errors'
import { hit, rateLimit } from '../../../shared/rate-limit'

const sessionCookie = (env: Env) => ({
	httpOnly: true,
	sameSite: 'lax' as const,
	path: '/',
	secure: env.NODE_ENV === 'production',
	maxAge: env.SESSION_TTL_SECONDS * 1000, // Express la convierte a segundos en Max-Age
})

export function authRoutes(c: Container) {
	const r = Router()

	// Límite propio, aparte del general: se lee en cada petición para que se pueda ajustar sin reiniciar
	const registerLimit: RequestHandler = async (req, _res, next) => {
		const max = c.env.REGISTER_PER_HOUR
		if (max > 0 && !(await hit(c.redis, 'register', `${req.ip}`, 60 * 60, max))) throw TooManyRequests()
		next()
	}

	r.post('/register', registerLimit, async (req, res) => {
		const { user, sid } = await c.auth.register.execute(RegisterInput.parse(req.body))
		res.status(201).cookie('sid', sid, sessionCookie(c.env)).json(user)
	})

	r.post(
		'/login',
		rateLimit(c.redis, {
			name: 'login',
			windowSec: 60,
			max: 5,
			key: (req) => `${req.ip}:${String(req.body?.email ?? '').toLowerCase()}`,
		}),
		async (req, res) => {
			const { user, sid } = await c.auth.login.execute(LoginInput.parse(req.body))
			res.cookie('sid', sid, sessionCookie(c.env)).json(user)
		},
	)

	r.post('/logout', async (req, res) => {
		requireUser(req.actor)
		// requireUser garantiza que el actor salió de esta cookie, así que el sid existe.
		await c.auth.logout.execute(parseCookie(req.headers.cookie ?? '').sid!)
		res.clearCookie('sid', sessionCookie(c.env)).status(204).end()
	})

	r.get('/me', async (req, res) => {
		const user = await c.auth.me.execute(requireActor(req.actor).userId)
		res.json(c.env.ADMIN_USER_IDS.has(user.id) ? { ...user, admin: true } : user)
	})

	// «Mis datos»: solo con la sesión (un token de la API o del MCP no descarga ni borra la cuenta)
	r.get('/me/export', async (req, res) => {
		const { userId } = requireUser(req.actor)
		res
			.attachment(`atekos-mis-datos-${new Date().toISOString().slice(0, 10)}.json`)
			.json(await c.auth.account.export(userId))
	})

	r.delete('/me', async (req, res) => {
		const { userId } = requireUser(req.actor)
		const { password } = DeleteAccountInput.parse(req.body)
		await c.auth.account.delete(userId, password)
		res.clearCookie('sid', sessionCookie(c.env)).status(204).end()
	})

	return r
}
