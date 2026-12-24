import { Router, type Request, type RequestHandler } from 'express'
import {
	AcceptInput,
	BlockInput,
	InviteInput,
	LinkInput,
	LinkPatchInput,
	LinkSceneInput,
	MemberPatchInput,
	RoomInput,
	RoomInviteInput,
	RoomJoinInput,
	RoomMessageInput,
	SharedMessageInput,
	SharedTemplateInput,
	SharingPatchInput,
} from '@atekos/shared'
import type { Container } from '../../container'
import { requireUser } from '../../shared/auth'
import { parseId } from '../../shared/params'
import { rateLimit } from '../../shared/rate-limit'

/** Qué anotar cuando el dueño cambia algo por /displays/:deviceId/…; null si no hay nada que anotar. */
export function ownerAction(method: string, path: string, body: unknown): [action: string, detail: string] | null {
	const b = (body ?? {}) as { id?: unknown; name?: unknown; activeTemplateId?: unknown }
	const [, first = '', second] = path.split('/')
	const write = method === 'PUT' || method === 'PATCH'
	if (write && (first === 'vars' || first === 'data')) return ['cambió datos', Object.keys(b).join(', ')]
	if (method === 'PUT' && (first === 'template' || first === 'templates'))
		return ['cambió la plantilla', String(second ?? b.id)]
	if (method === 'PATCH' && !first && typeof b.activeTemplateId === 'string')
		return ['cambió la plantilla', b.activeTemplateId]
	if (method === 'DELETE' && first === 'templates') return ['borró la plantilla', String(second)]
	if (method === 'POST' && first === 'events') return ['envió el evento', String(b.name)]
	return null
}

export function sharingRoutes(c: Container) {
	const r = Router()
	const k = c // como las demás rutas: nada de `c` se toca hasta que llega una petición
	const user = (req: Request) => requireUser(req.actor).userId
	const disp = (req: Request<{ id: string }>) => parseId(req.params.id, 'Pantalla')
	const room = (req: Request<{ id: string }>) => parseId(req.params.id, 'Sala')
	const limit = (name: string, windowSec: number, max: number): RequestHandler =>
		rateLimit(c.redis, { name, windowSec, max, key: (req) => user(req) })
	const invites = limit('invite', 3600, 20)
	const actions = limit('shared', 60, 60)
	const chat = limit('chat', 60, 20)

	r.use('/displays/:deviceId', (req, res, next) => {
		const { actor } = req
		const what = ownerAction(req.method, req.path, req.body)
		const { deviceId } = req.params as { deviceId: string }
		if (what && actor.kind !== 'anonymous')
			res.on('finish', () => {
				if (res.statusCode >= 300) return
				k.sharing.logOwner(actor.userId, deviceId, ...what).catch((err) => c.logger.warn({ err }, 'actividad'))
			})
		next()
	})

	// ---------- Dueño: quién puede qué ----------
	r.get('/displays/:deviceId/members', async (req, res) => {
		res.json(await k.sharing.members(user(req), req.params.deviceId))
	})
	r.post('/displays/:deviceId/members', invites, async (req, res) => {
		await k.sharing.invite(user(req), String(req.params.deviceId), InviteInput.parse(req.body))
		res.status(201).json({ ok: true })
	})
	r.patch('/displays/:deviceId/members/:userId', async (req, res) => {
		const { permissions } = MemberPatchInput.parse(req.body)
		const guest = parseId(req.params.userId, 'Invitado')
		await k.sharing.setPermissions(user(req), req.params.deviceId, guest, permissions)
		res.status(204).end()
	})
	r.delete('/displays/:deviceId/members/:userId', async (req, res) => {
		await k.sharing.remove(user(req), req.params.deviceId, parseId(req.params.userId, 'Invitado'))
		res.status(204).end()
	})
	r.patch('/displays/:deviceId/sharing', async (req, res) => {
		await k.sharing.pause(user(req), req.params.deviceId, SharingPatchInput.parse(req.body).paused)
		res.status(204).end()
	})

	// ---------- Compartidas conmigo: solo con sesión; los tokens no llegan ----------
	r.get('/shared', async (req, res) => {
		res.json(await k.sharing.list(user(req)))
	})
	r.get('/shared/:id', async (req, res) => {
		res.json(await k.sharing.view(user(req), disp(req)))
	})
	r.get('/shared/:id/assets', async (req, res) => {
		res.json(await k.sharing.assets(user(req), disp(req)))
	})
	// cada consulta acompaña a un cambio: comparte ventana con los cambios, con su propio contador
	r.get('/shared/:id/state', limit('shared-state', 60, 90), async (req, res) => {
		res.json(await k.sharing.state(user(req), disp(req as Request<{ id: string }>)))
	})
	r.post('/shared/:id/accept', async (req, res) => {
		// sin `?? {}`: un formulario de otro origen no puede mandar JSON
		await k.sharing.accept(user(req), disp(req), AcceptInput.parse(req.body).link)
		res.status(204).end()
	})
	r.delete('/shared/:id', async (req, res) => {
		await k.sharing.leave(user(req), disp(req))
		res.status(204).end()
	})
	r.post('/shared/:id/events', actions, async (req, res) => {
		await k.sharing.message(user(req), disp(req as Request<{ id: string }>), SharedMessageInput.parse(req.body))
		res.status(202).json({ ok: true })
	})
	r.patch('/shared/:id/vars', actions, async (req, res) => {
		await k.sharing.setData(user(req), disp(req as Request<{ id: string }>), req.body)
		res.status(204).end()
	})
	r.put('/shared/:id/template', actions, async (req, res) => {
		await k.sharing.setTemplate(user(req), disp(req as Request<{ id: string }>), SharedTemplateInput.parse(req.body))
		res.status(204).end()
	})

	// bloquear no comparte límite con invitar: es la salida de quien está siendo molestado
	r.post('/blocks', actions, async (req, res) => {
		await k.sharing.block(user(req), BlockInput.parse(req.body).username)
		res.status(201).json({ ok: true })
	})
	r.delete('/blocks/:userId', async (req, res) => {
		await k.sharing.unblock(user(req), parseId(req.params.userId, 'Usuario'))
		res.status(204).end()
	})

	// ---------- Salas ----------
	r.get('/rooms', async (req, res) => {
		res.json(await k.rooms.list(user(req)))
	})
	r.post('/rooms', invites, async (req, res) => {
		res.status(201).json(await k.rooms.create(user(req), RoomInput.parse(req.body).name))
	})
	r.get('/rooms/:id', async (req, res) => {
		res.json(await k.rooms.get(user(req), room(req)))
	})
	r.post('/rooms/:id/members', invites, async (req, res) => {
		const { username } = RoomInviteInput.parse(req.body)
		await k.rooms.invite(user(req), room(req as Request<{ id: string }>), username)
		res.status(201).json({ ok: true })
	})
	r.put('/rooms/:id/me', async (req, res) => {
		await k.rooms.join(user(req), room(req), RoomJoinInput.parse(req.body ?? {}).deviceId)
		res.status(204).end()
	})
	r.delete('/rooms/:id/members/:userId', async (req, res) => {
		await k.rooms.leave(user(req), room(req), parseId(req.params.userId, 'Usuario'))
		res.status(204).end()
	})
	r.delete('/rooms/:id/me', async (req, res) => {
		await k.rooms.leave(user(req), room(req))
		res.status(204).end()
	})
	r.post('/rooms/:id/messages', chat, async (req, res) => {
		const { text } = RoomMessageInput.parse(req.body)
		await k.rooms.post(user(req), room(req as Request<{ id: string }>), text)
		res.status(201).json({ ok: true })
	})

	// ---------- Enlaces entre pantallas ----------
	const link = (req: Request) => parseId(req.params.id as string | undefined, 'Enlace')
	r.get('/links', async (req, res) => {
		res.json(await k.links.list(user(req)))
	})
	r.post('/links', invites, async (req, res) => {
		res.status(201).json(await k.links.create(user(req), LinkInput.parse(req.body)))
	})
	r.patch('/links/:id', actions, async (req, res) => {
		res.json(await k.links.patch(user(req), link(req), LinkPatchInput.parse(req.body)))
	})
	// La escena de un tipo de enlace en una pantalla: la tuya, o una ajena con «plantillas»
	r.put('/links/scene', actions, async (req, res) => {
		const { display, kind } = LinkSceneInput.parse(req.body)
		res.json(await k.sharing.linkScene(user(req), display, kind))
	})
	r.delete('/links/:id', async (req, res) => {
		await k.links.remove(user(req), link(req))
		res.status(204).end()
	})

	return r
}
