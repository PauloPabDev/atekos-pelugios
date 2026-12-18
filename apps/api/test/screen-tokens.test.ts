// Tokens por pantalla (docs/compartir-pantallas/PLAN.md, regla 2): datos y eventos a pantallas propias o compartidas,
// con el permiso del dueño comprobado en cada petición.
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { TemplateV2 } from '@atekos/shared/v2'
import { startStack } from './stack'

let s: Awaited<ReturnType<typeof startStack>>
beforeAll(async () => {
	s = await startStack()
})
afterAll(() => s?.stop())

const api = (path: string) => `/api/v1${path}`
let n = 0
async function registered() {
	const name = `token${++n}`
	const agent = request.agent(s.url)
	const res = await agent
		.post(api('/auth/register'))
		.send({ email: `${name}@x.com`, username: name, password: 'clave-larga-123' })
		.expect(201)
	return { agent, name, id: res.body.id as string }
}
type Person = Awaited<ReturnType<typeof registered>>

const template: TemplateV2 = {
	id: 'uno',
	screen: { rot: 90 },
	vars: { msg: 'hola', otra: '' },
	layers: [{ id: 'base', items: [{ type: 'text', x: 4, y: 4, size: 16, text: '{msg}' }] }],
}
let macs = 0
async function screen(p: Person) {
	const deviceId = `md-0000000002${String(++macs).padStart(2, '0')}`
	const res = await p.agent
		.post(api('/displays'))
		.send({ deviceId, name: `De ${p.name}` })
		.expect(201)
	await p.agent
		.put(api(`/displays/${deviceId}/template`))
		.send(template)
		.expect(200)
	return { deviceId, id: res.body.id as string }
}
const token = (p: Person, displayIds: string[], scopes = ['display:vars', 'display:events']) =>
	p.agent.post(api('/tokens')).send({ name: 'n8n', scopes, displayIds })
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` })
const vars = (deviceId: string, t: string, body: object, method: 'patch' | 'put' = 'patch') =>
	request(s.url)
		[method](api(`/displays/${deviceId}/vars`))
		.set(bearer(t))
		.send(body)
const event = (deviceId: string, t: string, body: object) =>
	request(s.url)
		.post(api(`/displays/${deviceId}/events`))
		.set(bearer(t))
		.send(body)

describe('tokens por pantalla', () => {
	it('en la pantalla propia: datos y eventos, y nada más', async () => {
		const ana = await registered()
		const d = await screen(ana)
		const other = await screen(ana)
		const t = (await token(ana, [d.id]).expect(201)).body
		expect(t).toMatchObject({ scopes: ['display:vars', 'display:events'], displayIds: [d.id], displayId: null })

		await vars(d.deviceId, t.token, { msg: 'desde n8n' }).expect(200, { ok: true })
		await vars(d.deviceId, t.token, { msg: 'todo' }, 'put').expect(200)
		const seen = await ana.agent.get(api(`/displays/${d.deviceId}`)).expect(200)
		expect(seen.body.vars ?? seen.body.values).toMatchObject({ msg: 'todo' })
		await event(d.deviceId, t.token, { name: 'hola' }).expect(409) // desconectada: llegó hasta la placa

		// otra pantalla del mismo dueño, no incluida en el token
		await vars(other.deviceId, t.token, { msg: 'no' }).expect(404)
		// lo demás no lo abre
		await request(s.url)
			.get(api(`/displays/${d.deviceId}`))
			.set(bearer(t.token))
			.expect(404)
		await request(s.url)
			.get(api('/displays'))
			.set(bearer(t.token))
			.expect((r) => expect(r.status).not.toBe(200))
		await request(s.url).get(api('/tokens')).set(bearer(t.token)).expect(401)
		await request(s.url)
			.put(api(`/displays/${d.deviceId}/template`))
			.set(bearer(t.token))
			.send(template)
			.expect(404)

		// solo datos: un evento con variables también es cambiar datos
		const onlyEvents = (await token(ana, [d.id], ['display:events']).expect(201)).body
		await vars(d.deviceId, onlyEvents.token, { msg: 'no' }).expect(403)
		await event(d.deviceId, onlyEvents.token, { name: 'hola', v: { msg: 'x' } }).expect(403)

		// revocado, deja de valer al momento
		await ana.agent.delete(api(`/tokens/${t.id}`)).expect(204)
		await vars(d.deviceId, t.token, { msg: 'tarde' }).expect(401)
	})

	it('en una compartida vale lo que el dueño permite ahora', async () => {
		const ana = await registered()
		const eva = await registered()
		const d = await screen(ana)

		// sin acceso no se puede ni crear
		await token(eva, [d.id]).expect(404)
		await ana.agent
			.post(api(`/displays/${d.deviceId}/members`))
			.send({ username: eva.name, permissions: ['datos'] })
			.expect(201)
		await token(eva, [d.id]).expect(404) // invitada sin aceptar
		await eva.agent
			.post(api(`/shared/${d.id}/accept`))
			.send({})
			.expect(204)
		const t = (await token(eva, [d.id]).expect(201)).body

		await vars(d.deviceId, t.token, { msg: 'de Eva' }).expect(200)
		await vars(d.deviceId, t.token, { msg: 'todo' }, 'put').expect(403) // reemplazar borraría lo del dueño
		await event(d.deviceId, t.token, { name: 'hola' }).expect(403) // sin «mensajes»
		const members = await ana.agent.get(api(`/displays/${d.deviceId}/members`)).expect(200)
		expect(members.body.activity[0]).toMatchObject({ who: eva.name, action: 'cambió datos' })

		// el dueño cambia permisos: vale en la siguiente petición
		await ana.agent
			.patch(api(`/displays/${d.deviceId}/members/${eva.id}`))
			.send({ permissions: ['mensajes'] })
			.expect(204)
		await vars(d.deviceId, t.token, { msg: 'no' }).expect(403)
		await event(d.deviceId, t.token, { name: 'hola' }).expect(409)

		// pausa y quitar: la pantalla deja de existir para el token
		await ana.agent
			.patch(api(`/displays/${d.deviceId}/sharing`))
			.send({ paused: true })
			.expect((r) => expect(r.status).toBeLessThan(300))
		await event(d.deviceId, t.token, { name: 'hola' }).expect(404)
		await ana.agent
			.patch(api(`/displays/${d.deviceId}/sharing`))
			.send({ paused: false })
			.expect((r) => expect(r.status).toBeLessThan(300))
		await ana.agent.delete(api(`/displays/${d.deviceId}/members/${eva.id}`)).expect(204)
		await event(d.deviceId, t.token, { name: 'hola' }).expect(404)
	})

	it('las reglas de alta: los scopes por pantalla no se mezclan', async () => {
		const ana = await registered()
		const d = await screen(ana)
		await token(ana, [d.id], ['display:vars', 'displays:write']).expect(400)
		await ana.agent
			.post(api('/tokens'))
			.send({ name: 'x', scopes: ['display:vars'] })
			.expect(400)
		await ana.agent
			.post(api('/tokens'))
			.send({ name: 'x', scopes: ['displays:write'], displayIds: [d.id] })
			.expect(400)
		await token(ana, ['00000000-0000-4000-8000-000000000000']).expect(404)
	})
})
