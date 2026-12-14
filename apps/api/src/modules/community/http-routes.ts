import { Router, type RequestHandler } from 'express'
import { z } from 'zod'
import {
	ChallengeInput,
	CollectionInput,
	CommentInput,
	GalleryQuery,
	LibraryApplyInput,
	LibraryCreateInput,
	LibraryPatchInput,
	PublishInput,
	ReportInput,
	ReviewInput,
} from '@atekos/shared'
import type { Container } from '../../container'
import { SKILL_NAMES, SKILLS, skillText } from '../../mcp/skills'
import { requireUser } from '../../shared/auth'
import { NotFound } from '../../shared/errors'
import { parseId } from '../../shared/params'
import { rateLimit } from '../../shared/rate-limit'
import type { Actor } from '../devices/domain/policy'

const viewer = (actor: Actor) => (actor.kind === 'user' ? actor.userId : null)

export function communityRoutes(c: Container) {
	const r = Router()
	const k = c.community // como las demás rutas: nada de `c` se toca hasta que llega una petición
	const pub = (id: unknown) => parseId(String(id), 'Publicación')
	const lib = (id: unknown) => parseId(String(id), 'Plantilla')

	// Guías para crear plantillas: las mismas del MCP, públicas
	r.get('/skills', (_req, res) => {
		res.json(SKILLS)
	})
	r.get('/skills/:name', (req, res) => {
		const name = SKILL_NAMES.find((n) => n === req.params.name)
		if (!name) throw NotFound('Guía')
		res.type('text/plain').send(skillText(name)) // que el navegador la muestre, no la descargue
	})

	// ---------- Biblioteca: solo sesión y solo lo propio ----------
	r.get('/library', async (req, res) => {
		res.json(await k.library.list(requireUser(req.actor).userId))
	})
	r.post('/library', async (req, res) => {
		const actor = requireUser(req.actor)
		const { title, template, deviceId } = LibraryCreateInput.parse(req.body)
		res
			.status(201)
			.json(await k.library.create(actor, { template, ...(title && { title }), ...(deviceId && { deviceId }) }))
	})
	r.get('/library/:id', async (req, res) => {
		res.json(await k.library.get(requireUser(req.actor).userId, lib(req.params.id)))
	})
	r.patch('/library/:id', async (req, res) => {
		const actor = requireUser(req.actor)
		const { title, template } = LibraryPatchInput.parse(req.body)
		res.json(
			await k.library.patch(actor.userId, lib(req.params.id), {
				...(title && { title }),
				...(template !== undefined && { template }),
			}),
		)
	})
	r.delete('/library/:id', async (req, res) => {
		await k.library.delete(requireUser(req.actor).userId, lib(req.params.id))
		res.status(204).end()
	})
	r.post('/library/:id/apply', async (req, res) => {
		const actor = requireUser(req.actor)
		const { deviceId, activate } = LibraryApplyInput.parse(req.body)
		const sent = await k.library.apply(actor, lib(req.params.id), deviceId, activate)
		await c.sharing.logOwner(actor.userId, sent.deviceId, 'cambió la plantilla', sent.templateId)
		res.json(sent)
	})

	// ---------- Galería: leer es público ----------
	// Lo que escribe otra gente va con ritmo propio
	const writes: RequestHandler = rateLimit(c.redis, {
		name: 'community',
		windowSec: 60,
		max: 20,
		key: ({ actor, ip }) => viewer(actor) ?? `${ip}`,
	})
	r.get('/community', async (req, res) => {
		res.json(await k.gallery.list(viewer(req.actor), GalleryQuery.parse(req.query)))
	})
	r.get('/community/:id', async (req, res) => {
		res.json(await k.gallery.get(viewer(req.actor), pub(req.params.id)))
	})
	r.post('/community', writes, async (req, res) => {
		const actor = requireUser(req.actor)
		res.status(201).json(await k.gallery.publish(actor.userId, PublishInput.parse(req.body)))
	})
	r.patch('/community/:id', async (req, res) => {
		const actor = requireUser(req.actor)
		const { hidden } = z.object({ hidden: z.boolean() }).parse(req.body)
		await k.gallery.setHidden(actor.userId, pub(req.params.id), hidden)
		res.status(204).end()
	})
	r.delete('/community/:id', async (req, res) => {
		await k.gallery.delete(requireUser(req.actor).userId, pub(req.params.id))
		res.status(204).end()
	})
	r.post('/community/:id/install', async (req, res) => {
		res.json(await k.gallery.install(requireUser(req.actor).userId, pub(req.params.id)))
	})
	const like =
		(on: boolean): RequestHandler<{ id: string }> =>
		async (req, res) => {
			await k.gallery.like(requireUser(req.actor).userId, pub(req.params.id), on)
			res.status(204).end()
		}
	r.put('/community/:id/like', like(true))
	r.delete('/community/:id/like', like(false))
	r.post('/community/:id/comments', writes, async (req, res) => {
		const actor = requireUser(req.actor)
		await k.gallery.comment(actor.userId, pub(req.params.id), CommentInput.parse(req.body).body)
		res.status(201).json({ ok: true })
	})
	r.delete('/community/:id/comments/:commentId', async (req, res) => {
		const actor = requireUser(req.actor)
		await k.gallery.deleteComment(actor.userId, pub(req.params.id), parseId(req.params.commentId, 'Comentario'))
		res.status(204).end()
	})
	r.post('/community/:id/report', writes, async (req, res) => {
		const actor = requireUser(req.actor)
		await k.gallery.report(actor.userId, pub(req.params.id), ReportInput.parse(req.body).reason)
		res.status(201).json({ ok: true })
	})

	// ---------- Plaza y moderación: solo administradores; para el resto no existe ----------
	const admin = (actor: Actor) => {
		if (actor.kind !== 'user' || !k.gallery.isAdmin(actor.userId)) throw NotFound('Recurso')
		return actor.userId
	}
	const a = Router()
	a.use((req, _res, next) => {
		admin(req.actor)
		next()
	})
	a.get('/', async (req, res) => {
		res.json(await k.plaza.get(admin(req.actor)))
	})
	a.get('/review', async (req, res) => {
		res.json(await k.gallery.review(admin(req.actor)))
	})
	a.post('/review/:id', async (req, res) => {
		await k.gallery.setStatus(pub(req.params.id), ReviewInput.parse(req.body).status)
		res.status(204).end()
	})
	a.post('/reports/:id/resolve', async (req, res) => {
		await k.gallery.resolveReport(parseId(req.params.id, 'Reporte'))
		res.status(204).end()
	})
	a.post('/challenges', async (req, res) => {
		await k.plaza.createChallenge(ChallengeInput.parse(req.body))
		res.status(201).json({ ok: true })
	})
	a.delete('/challenges/:id', async (req, res) => {
		await k.plaza.deleteChallenge(parseId(req.params.id, 'Reto'))
		res.status(204).end()
	})
	a.post('/collections', async (req, res) => {
		await k.plaza.createCollection(CollectionInput.parse(req.body))
		res.status(201).json({ ok: true })
	})
	a.delete('/collections/:id', async (req, res) => {
		await k.plaza.deleteCollection(parseId(req.params.id, 'Colección'))
		res.status(204).end()
	})
	const follow =
		(on: boolean): RequestHandler<{ id: string }> =>
		async (req, res) => {
			await k.plaza.follow(admin(req.actor), parseId(req.params.id, 'Usuario'), on)
			res.status(204).end()
		}
	a.put('/follow/:id', follow(true))
	a.delete('/follow/:id', follow(false))
	r.use('/plaza', a)

	return r
}
