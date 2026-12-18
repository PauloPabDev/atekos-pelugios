// Enlaces entre pantallas, de extremo a extremo: dos o tres pantallas simuladas por WebSocket.
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { CreatedApiToken } from '@atekos/shared'
import { ServerMessage, type TemplateV2 } from '@atekos/shared/v2'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { startStack } from './stack'

type Msg = { type: string } & Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let s: Awaited<ReturnType<typeof startStack>>
beforeAll(async () => {
	s = await startStack()
}, 180_000)
afterAll(() => s?.stop())

const api = (path: string) => `/api/v1${path}`
let n = 0
async function person() {
	const name = `enlace${++n}`
	const agent = request.agent(s.url)
	const res = await agent
		.post(api('/auth/register'))
		.send({ email: `${name}@x.com`, username: name, password: 'clave-larga-123' })
		.expect(201)
	return { agent, name, id: res.body.id as string }
}
type Person = Awaited<ReturnType<typeof person>>

const scene: TemplateV2 = {
	id: 'escena',
	vars: { texto: '', de: '' },
	layers: [{ id: 'base', items: [{ type: 'text', x: 4, y: 4, size: 16, text: '{texto}' }] }],
}
let macs = 0
// Una pantalla con su escena, conectada y sincronizada como una placa de verdad.
async function board(p: Person) {
	const deviceId = `md-0000000003${String(++macs).padStart(2, '0')}`
	const res = await p.agent
		.post(api('/displays'))
		.send({ deviceId, name: `De ${p.name}` })
		.expect(201)
	await p.agent
		.put(api(`/displays/${deviceId}/template`))
		.send(scene)
		.expect(200)
	const tok = CreatedApiToken.parse(
		(
			await p.agent
				.post(api('/tokens'))
				.send({ name: 'placa', scopes: ['display:connect'], displayId: res.body.id })
				.expect(201)
		).body,
	)
	const ws = new WebSocket(`${s.url.replace('http', 'ws')}/ws/device`, {
		headers: { authorization: `Bearer ${tok.token}` },
	})
	const inbox: Msg[] = []
	ws.on('message', (raw) => {
		const msg = JSON.parse(raw.toString()) as Msg
		ServerMessage.parse(msg)
		inbox.push(msg)
	})
	await once(ws, 'open', { signal: AbortSignal.timeout(5000) })
	const send = (m: unknown) => ws.send(JSON.stringify(m))
	send({
		type: 'hello',
		protocol: 2,
		deviceId,
		boot: 1,
		fw: '2.0.0',
		display: { w: 172, h: 320, rot: 0, fps: 20, buttons: 1, touch: false },
		caps: {
			items: ['pixels', 'sprite', 'line', 'rect', 'circle', 'ellipse', 'arc', 'poly', 'path', 'text', 'image'],
			fonts: ['mono', 'sans', 'pixel'],
			fmts: ['idx', 'rgb'],
		},
		limits: { tpl: 65536, msg: 1048576, assets: 1048576, vars: 128, nodes: 4096, keys: 512 },
		have: { tpl: null, assets: {} },
	})
	await vi.waitFor(
		() =>
			expect(
				inbox.find((m) => m.type === 'template'),
				JSON.stringify(inbox),
			).toBeTruthy(),
		{ timeout: 8000 },
	)
	const tpl = inbox.find((m) => m.type === 'template')!
	send({ type: 'ack', of: 'template', rev: tpl.rev, ok: true })
	await vi.waitFor(() => expect(inbox.find((m) => m.type === 'vars')).toBeTruthy(), { timeout: 8000 })
	inbox.length = 0
	let ids = 0
	return {
		id: res.body.id as string,
		deviceId,
		inbox,
		/** La placa hace `send`: el servidor responde ack y lo reenvía por los enlaces. */
		async press(name: string, data: object = {}) {
			const id = ++ids
			send({ type: 'event', id, name, data, uptime: 10 })
			await vi.waitFor(() => expect(inbox).toContainEqual({ type: 'ack', of: 'event', id }), { timeout: 5000 })
		},
		events: () => inbox.filter((m) => m.type === 'event'),
		close: () => ws.close(),
	}
}
const settle = () => sleep(400) // lo reenviado sale después del ack

const share = async (owner: Person, deviceId: string, guest: Person, permissions: string[], id: string) => {
	await owner.agent
		.post(api(`/displays/${deviceId}/members`))
		.send({ username: guest.name, permissions })
		.expect(201)
	await guest.agent
		.post(api(`/shared/${id}/accept`))
		.send({})
		.expect(204)
}

describe('enlaces entre pantallas', () => {
	it('un mensaje de una pantalla llega a la otra, con permiso y mientras dure', async () => {
		const paulo = await person()
		const novia = await person()
		const mia = await board(paulo)
		const suya = await board(novia)

		// sin acceso a la suya no se puede enlazar
		await paulo.agent
			.post(api('/links'))
			.send({ name: 'Nosotros', kind: 'mensaje', displays: [mia.id, suya.id] })
			.expect(404)
		await share(novia, suya.deviceId, paulo, ['mensajes'], suya.id)
		const link = (
			await paulo.agent
				.post(api('/links'))
				.send({ name: 'Nosotros', kind: 'mensaje', displays: [mia.id, suya.id] })
				.expect(201)
		).body
		expect(link).toMatchObject({ kind: 'mensaje', event: 'mensaje', isOwner: true, paused: false })
		// la novia lo ve: está su pantalla
		const hers = (await novia.agent.get(api('/links')).expect(200)).body
		expect(hers).toMatchObject([{ id: link.id, isOwner: false, owner: paulo.name }])

		await mia.press('mensaje', { texto: 'te quiero' })
		await settle()
		expect(suya.events()).toEqual([{ type: 'event', name: 'mensaje', v: { texto: 'te quiero', de: paulo.name } }])
		expect(mia.events()).toEqual([]) // no vuelve a la que lo mandó

		// de vuelta: la pantalla de Paulo recibe porque él creó el enlace
		await suya.press('mensaje', { texto: 'y yo' })
		await settle()
		expect(mia.events()).toEqual([{ type: 'event', name: 'mensaje', v: { texto: 'y yo', de: novia.name } }])

		// otros nombres no viajan por un enlace de mensajes
		await mia.press('latido')
		await settle()
		expect(suya.events()).toHaveLength(1)

		// la novia le quita «mensajes»: lo de Paulo deja de llegarle al momento
		await novia.agent
			.patch(api(`/displays/${suya.deviceId}/members/${paulo.id}`))
			.send({ permissions: [] })
			.expect(204)
		await mia.press('mensaje', { texto: 'no llega' })
		await settle()
		expect(suya.events()).toHaveLength(1)

		// y saca su pantalla del enlace: tampoco sale nada de ella
		await novia.agent.delete(api(`/links/${link.id}`)).expect(204)
		await suya.press('mensaje', { texto: 'tampoco' })
		await settle()
		expect(mia.events()).toHaveLength(1)
		expect((await paulo.agent.get(api('/links')).expect(200)).body[0].displays).toHaveLength(1)
		mia.close()
		suya.close()
	})

	it('chat: las cuatro últimas líneas en cada pantalla, también en la que escribe', async () => {
		const ana = await person()
		const a = await board(ana)
		const b = await board(ana)
		await ana.agent
			.post(api('/links'))
			.send({ name: 'Casa', kind: 'chat', displays: [a.id, b.id] })
			.expect(201)
		await a.press('chat', { texto: 'hola' })
		await settle()
		for (const dev of [a, b]) {
			expect(dev.inbox).toContainEqual(
				expect.objectContaining({ type: 'vars', v: expect.objectContaining({ chat4: `${ana.name}: hola` }) }),
			)
			expect(dev.events()).toEqual([{ type: 'event', name: 'chat', v: { de: ana.name } }])
		}
		a.close()
		b.close()
	})

	it('pausa y tope por minuto', async () => {
		const ana = await person()
		const a = await board(ana)
		const b = await board(ana)
		const link = (
			await ana.agent
				.post(api('/links'))
				.send({ name: 'Latido', kind: 'latido', displays: [a.id, b.id] })
				.expect(201)
		).body
		await ana.agent
			.patch(api(`/links/${link.id}`))
			.send({ paused: true })
			.expect(200)
		await a.press('latido')
		await settle()
		expect(b.events()).toEqual([])
		await ana.agent
			.patch(api(`/links/${link.id}`))
			.send({ paused: false })
			.expect(200)
		for (let i = 0; i < 33; i++) await a.press('latido')
		await settle()
		expect(b.events()).toHaveLength(30)
		a.close()
		b.close()
	})
})

describe('poner la escena de un enlace', () => {
	it('el dueño la pone en un paso; un invitado necesita «Cambiar escenas»', async () => {
		const ana = await person()
		const eva = await person()
		const deviceId = `md-0000000004${String(++macs).padStart(2, '0')}`
		const { body } = await ana.agent.post(api('/displays')).send({ deviceId, name: 'Sala' }).expect(201)

		const put = await ana.agent.put(api('/links/scene')).send({ display: body.id, kind: 'latido' }).expect(200)
		expect(put.body).toEqual({ templateId: 'enlace-latido' })
		const detail = await ana.agent.get(api(`/displays/${deviceId}`)).expect(200)
		expect(detail.body.template.id).toBe('enlace-latido')

		await share(ana, deviceId, eva, ['mensajes'], body.id)
		await eva.agent.put(api('/links/scene')).send({ display: body.id, kind: 'chat' }).expect(403)
		await ana.agent.put(api('/links/scene')).send({ display: body.id, kind: 'otro' }).expect(400)
	})
})
