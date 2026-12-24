import { readFileSync } from 'node:fs'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { TemplateV2 } from '@atekos/shared/v2'
import { clip } from '../src/modules/sharing/rooms'
import { startStack } from './stack'

let s: Awaited<ReturnType<typeof startStack>>
beforeAll(async () => {
	s = await startStack()
})
afterAll(() => s?.stop())

const api = (path: string) => `/api/v1${path}`
let n = 0
async function registered() {
	const name = `persona${++n}`
	const agent = request.agent(s.url)
	const res = await agent
		.post(api('/auth/register'))
		.send({ email: `${name}@x.com`, username: name, password: 'clave-larga-123' })
		.expect(201)
	return { agent, name, id: res.body.id as string }
}
type Person = Awaited<ReturnType<typeof registered>>

const template = (id: string): TemplateV2 => ({
	id,
	screen: { rot: 90 },
	vars: { msg: 'hola', secreto: '' },
	layers: [{ id: 'base', items: [{ type: 'text', x: 4, y: 4, size: 16, text: '{msg}' }] }],
})
let macs = 0
async function screen(p: Person, id = 'uno') {
	const deviceId = `md-0000000001${String(++macs).padStart(2, '0')}`
	const res = await p.agent
		.post(api('/displays'))
		.send({ deviceId, name: `Pantalla de ${p.name}` })
		.expect(201)
	await p.agent
		.put(api(`/displays/${deviceId}/template`))
		.send(template(id))
		.expect(200)
	return { deviceId, id: res.body.id as string }
}
const invite = (owner: Person, deviceId: string, guest: Person, permissions: string[] = [], link = false) =>
	owner.agent.post(api(`/displays/${deviceId}/members`)).send({ username: guest.name, permissions, link })
const accept = (guest: Person, id: string, body: object = {}) =>
	guest.agent.post(api(`/shared/${id}/accept`)).send(body)

describe('pantallas compartidas', () => {
	it('denegado por defecto, cada permiso abre solo lo suyo y revocar corta todo', async () => {
		const ana = await registered()
		const eva = await registered()
		const d = await screen(ana)
		await ana.agent
			.put(api(`/displays/${d.deviceId}/template`))
			.send(template('otra'))
			.expect(200)
		await ana.agent
			.put(api(`/displays/${d.deviceId}/constants`))
			.send({ constants: { secreto: 'si', ajena: 'no' } })
			.expect(200)
		await eva.agent.get(api(`/shared/${d.id}`)).expect(404)

		await invite(ana, d.deviceId, eva).expect(201)
		await eva.agent.get(api(`/shared/${d.id}`)).expect(404) // sin aceptar no ve nada
		await eva.agent.post(api(`/shared/${d.id}/accept`)).expect(400) // sin cuerpo JSON: sería falsificable
		await accept(eva, d.id).expect(204)

		const seen = await eva.agent.get(api(`/shared/${d.id}`)).expect(200)
		expect(seen.body).toMatchObject({ owner: ana.name, isOwner: false, permissions: [] })
		expect(seen.body.vars).toEqual({ secreto: 'si' }) // la constante que la plantilla no declara, no
		await eva.agent.get(api(`/shared/${d.id}/assets`)).expect(200)

		// las rutas del dueño siguen siendo solo del dueño
		await eva.agent.get(api(`/displays/${d.deviceId}`)).expect(404)
		await eva.agent
			.patch(api(`/displays/${d.deviceId}/vars`))
			.send({ msg: 'no' })
			.expect(404)
		await eva.agent.delete(api(`/displays/${d.deviceId}`)).expect(404)
		await invite(eva, d.deviceId, ana).expect(404)

		const actions = {
			mensajes: () => eva.agent.post(api(`/shared/${d.id}/events`)).send({ name: 'hola' }),
			datos: () => eva.agent.patch(api(`/shared/${d.id}/vars`)).send({ msg: 'de Eva' }),
			plantillas: () => eva.agent.put(api(`/shared/${d.id}/template`)).send({ templateId: 'uno' }),
		}
		// la matriz permiso × acción: sin conexión, el evento autorizado llega hasta «desconectada» (409)
		const allowed = { mensajes: 409, datos: 204, plantillas: 204 }
		for (const granted of ['', 'mensajes', 'datos', 'plantillas'] as const) {
			await ana.agent
				.patch(api(`/displays/${d.deviceId}/members/${eva.id}`))
				.send({ permissions: granted ? [granted] : [] })
				.expect(204)
			for (const [name, act] of Object.entries(actions)) {
				const res = await act()
				expect([granted, name, res.status]).toEqual([
					granted,
					name,
					name === granted ? allowed[name as keyof typeof allowed] : 403,
				])
			}
		}

		// con «plantillas» puede enviar de SU biblioteca, sin pisar las del dueño
		const item = await eva.agent
			.post(api('/library'))
			.send({ template: template('uno') })
			.expect(201)
		await eva.agent
			.put(api(`/shared/${d.id}/template`))
			.send({ libraryId: item.body.id })
			.expect(204)
		expect((await ana.agent.get(api(`/displays/${d.deviceId}`)).expect(200)).body.activeTemplateId).toBe('uno-2')
		const foreign = await ana.agent
			.post(api('/library'))
			.send({ template: template('mia') })
			.expect(201)
		await eva.agent
			.put(api(`/shared/${d.id}/template`))
			.send({ libraryId: foreign.body.id })
			.expect(404)

		// queda escrito quién hizo qué, también lo del dueño
		await ana.agent
			.patch(api(`/displays/${d.deviceId}/vars`))
			.send({ msg: 'de Ana' })
			.expect(200)
		await new Promise((r) => setTimeout(r, 200)) // se anota al terminar la respuesta
		const { body } = await ana.agent.get(api(`/displays/${d.deviceId}/members`)).expect(200)
		const log = body.activity.map((a: { who: string; action: string }) => `${a.who} ${a.action}`)
		expect(log).toContain(`${eva.name} cambió datos`)
		expect(log).toContain(`${eva.name} cambió la plantilla`)
		expect(log).toContain(`${ana.name} cambió datos`)

		// la web manda cada cambio solo: repetirlo enseguida no llena el historial
		const entries = async () =>
			(await ana.agent.get(api(`/displays/${d.deviceId}/members`)).expect(200)).body.activity.length
		await eva.agent
			.patch(api(`/displays/${d.deviceId}/members/${eva.id}`))
			.send({ permissions: ['datos'] })
			.expect(404)
		await ana.agent
			.patch(api(`/displays/${d.deviceId}/members/${eva.id}`))
			.send({ permissions: ['datos'] })
			.expect(204)
		const send = (msg: string) => eva.agent.patch(api(`/shared/${d.id}/vars`)).send({ msg }).expect(204)
		await send('a')
		const before = await entries()
		await send('ab')
		await send('abc')
		expect(await entries()).toBe(before)

		// quien puede cambiar datos puede preguntar qué tiene la pantalla, para saber que llegaron
		expect((await eva.agent.get(api(`/shared/${d.id}/state`)).expect(200)).body).toMatchObject({
			online: false,
			fresh: false,
		})
		await ana.agent
			.patch(api(`/displays/${d.deviceId}/members/${eva.id}`))
			.send({ permissions: [] })
			.expect(204)
		await eva.agent.get(api(`/shared/${d.id}/state`)).expect(403)

		// los tokens del invitado no entran
		const token = await eva.agent
			.post(api('/tokens'))
			.send({ name: 't', scopes: ['displays:write'] })
			.expect(201)
		await request(s.url)
			.get(api(`/shared/${d.id}`))
			.set('authorization', `Bearer ${token.body.token}`)
			.expect(401)

		await ana.agent
			.patch(api(`/displays/${d.deviceId}/sharing`))
			.send({ paused: true })
			.expect(204)
		await eva.agent.get(api(`/shared/${d.id}`)).expect(404)
		await ana.agent
			.patch(api(`/displays/${d.deviceId}/sharing`))
			.send({ paused: false })
			.expect(204)
		await eva.agent.get(api(`/shared/${d.id}`)).expect(200)

		await ana.agent.delete(api(`/displays/${d.deviceId}/members/${eva.id}`)).expect(204)
		for (const act of Object.values(actions)) await act().expect(404)
		await eva.agent.get(api(`/shared/${d.id}`)).expect(404)
		await eva.agent.get(api(`/shared/${d.id}/assets`)).expect(404)
	})

	it('vincula dos pantallas, limita a 5 invitados y bloquear corta en los dos sentidos', async () => {
		const ana = await registered()
		const eva = await registered()
		const a = await screen(ana)
		const e = await screen(eva)
		await invite(ana, a.deviceId, eva, ['mensajes'], true).expect(201)
		await accept(eva, a.id, { link: { deviceId: e.deviceId, permissions: ['datos'] } }).expect(204)
		// cada una ve la de la otra, y la suya de al lado
		const view = await ana.agent.get(api(`/shared/${e.id}`)).expect(200)
		expect(view.body.permissions).toEqual(['datos'])
		expect(view.body.linked).toEqual([{ id: a.id, name: `Pantalla de ${ana.name}` }])
		await ana.agent.get(api(`/shared/${a.id}`)).expect(200)

		for (let i = 0; i < 4; i++) await invite(ana, a.deviceId, await registered()).expect(201)
		const sixth = await invite(ana, a.deviceId, await registered()).expect(422)
		expect(sixth.body.error).toBe('quota_exceeded')

		await eva.agent.post(api('/blocks')).send({ username: ana.name }).expect(201)
		await eva.agent.get(api(`/shared/${a.id}`)).expect(404)
		await ana.agent.get(api(`/shared/${e.id}`)).expect(404)
		await invite(eva, e.deviceId, ana).expect(422)
		await invite(ana, a.deviceId, eva).expect(422)
	})
})

describe('salas', () => {
	it('el mensaje llega a la pantalla de cada quien sin dar acceso a ella', async () => {
		const ana = await registered()
		const eva = await registered()
		const leo = await registered()
		const a = await screen(ana)
		const e = await screen(eva)
		const chat = JSON.parse(readFileSync(new URL('../../web/src/examples-v2/chat.json', import.meta.url), 'utf8'))
		await ana.agent
			.put(api(`/displays/${a.deviceId}/template`))
			.send(chat)
			.expect(200)

		const room = (await ana.agent.post(api('/rooms')).send({ name: 'Casa' }).expect(201)).body.id as string
		await eva.agent.get(api(`/rooms/${room}`)).expect(404)
		await ana.agent
			.post(api(`/rooms/${room}/members`))
			.send({ username: eva.name })
			.expect(201)
		await eva.agent
			.post(api(`/rooms/${room}/messages`))
			.send({ text: 'sin aceptar' })
			.expect(404)
		// nadie pone una pantalla ajena
		await eva.agent
			.put(api(`/rooms/${room}/me`))
			.send({ deviceId: a.deviceId })
			.expect(404)
		await eva.agent
			.put(api(`/rooms/${room}/me`))
			.send({ deviceId: e.deviceId })
			.expect(204)
		await ana.agent
			.put(api(`/rooms/${room}/me`))
			.send({ deviceId: a.deviceId })
			.expect(204)

		await ana.agent
			.post(api(`/rooms/${room}/messages`))
			.send({ text: 'primero' })
			.expect(201)
		await eva.agent
			.post(api(`/rooms/${room}/messages`))
			.send({ text: 'ñ'.repeat(120) })
			.expect(201)
		for (const [p, d] of [
			[ana, a],
			[eva, e],
		] as const) {
			const vars = (await p.agent.get(api(`/displays/${d.deviceId}`)).expect(200)).body.vars
			expect(vars.chat3).toBe(`${ana.name}: primero`)
			expect(vars.chat4.startsWith(`${eva.name}: ñ`)).toBe(true)
			expect(Buffer.byteLength(vars.chat4)).toBeLessThanOrEqual(200)
			expect(vars.chat1).toBe('')
		}
		await eva.agent.get(api(`/shared/${a.id}`)).expect(404) // la sala no comparte pantallas

		await leo.agent.get(api(`/rooms/${room}`)).expect(404)
		await eva.agent
			.post(api(`/rooms/${room}/members`))
			.send({ username: leo.name })
			.expect(404)
		await eva.agent.delete(api(`/rooms/${room}/members/${ana.id}`)).expect(404)
		await ana.agent.delete(api(`/rooms/${room}/members/${eva.id}`)).expect(204)
		await eva.agent.get(api(`/rooms/${room}`)).expect(404)
		await ana.agent.delete(api(`/rooms/${room}/me`)).expect(204) // sale el dueño: se borra
		expect((await ana.agent.get(api('/rooms')).expect(200)).body).toEqual([])
	})

	it('clip no parte un carácter', () => {
		expect(clip('ññ', 3)).toBe('ñ')
		expect(clip('a👍', 4)).toBe('a')
	})
})
