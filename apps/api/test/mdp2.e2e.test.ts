import { once } from 'node:events'
import { createHmac, randomBytes } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { CreatedApiToken, type Scope } from '@atekos/shared'
import { ServerMessage, decodeAsset, stripUi, templateRev, verifyAsset, type TemplateV2 } from '@atekos/shared/v2'
import { PNG } from 'pngjs'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { isForbiddenWebhookIp, webhookSender } from '../src/modules/displays/infrastructure/webhook-sender'
import { startStack } from './stack'

// MDP2 de extremo a extremo: API real + una pantalla simulada por WebSocket.

// Webhooks: la única ficción son los nombres `*.test`. Su DNS sale de esta tabla y `hook.test` llega a un servidor
// local (la guardia SSRF no dejaría conectar a 127.0.0.1); lo demás usa el DNS y el https de verdad.
const net = vi.hoisted(() => ({ dns: new Map([['hook.test', '93.184.215.14']]), port: 0 }))
vi.mock('node:dns', async (original) => {
	const real = await original<typeof import('node:dns')>()
	const lookup = (host: string, opts: never, cb: (err: Error | null, addrs?: unknown) => void) => {
		if (!host.endsWith('.test')) return real.lookup(host, opts, cb as never)
		const address = net.dns.get(host)
		if (address) return cb(null, [{ address, family: 4 }])
		cb(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
	}
	return { ...real, lookup, default: { ...real, lookup } }
})
vi.mock('node:https', async (original) => {
	const real = (await original<{ default: typeof import('node:https') }>()).default
	const { request: plain } = await import('node:http')
	const request = (url: URL, opts: object, cb: () => void) =>
		url.hostname === 'hook.test'
			? plain({ ...opts, lookup: undefined, host: '127.0.0.1', port: net.port, path: url.pathname }, cb)
			: real.request(url, opts, cb)
	return { default: { ...real, request } }
})

type Msg = { type: string } & Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let s: Awaited<ReturnType<typeof startStack>>
beforeAll(async () => {
	s = await startStack()
}, 180_000)
afterAll(() => s?.stop())

const api = (path: string) => `/api/v1${path}`
const bearer = (t: string) => ({ authorization: `Bearer ${t}` })

let n = 0
async function user() {
	n++
	const agent = request.agent(s.url)
	const res = await agent
		.post(api('/auth/register'))
		.send({ email: `m2-${n}@x.com`, username: `m2u${n}`, password: 'clave-larga-123' })
		.expect(201)
	return { agent, id: res.body.id as string }
}
const hw = () => `md-BEEF${String(++n).padStart(8, '0')}`

async function token(agent: request.Agent, scopes: Scope[], displayId: string) {
	const res = await agent.post(api('/tokens')).send({ name: 'pantalla', scopes, displayId }).expect(201)
	return CreatedApiToken.parse(res.body)
}

async function setup(name = 'Sala') {
	const u = await user()
	const res = await u.agent.post(api('/displays')).send({ deviceId: hw(), name }).expect(201)
	const d = res.body as { id: string; deviceId: string; protocol: number; activeTemplateId: string }
	const path = api(`/displays/${d.deviceId}`)
	const tok = await token(u.agent, ['display:connect'], d.id)
	return { ...u, d, path, tok }
}

// Pantalla simulada: reensambla los frag y valida con zod todo lo que manda el servidor.
async function device(tok: string, o: { autoPong?: boolean } = {}) {
	const ws = new WebSocket(`${s.url.replace('http', 'ws')}/ws/device`, { headers: bearer(tok), ...o })
	const inbox: Msg[] = []
	const parts: Buffer[] = []
	let frames = 0
	ws.on('message', (raw) => {
		expect(raw.toString().length).toBeLessThanOrEqual(8192)
		const msg = JSON.parse(raw.toString()) as Msg
		ServerMessage.parse(msg)
		if (msg.type !== 'frag') return inbox.push(msg)
		frames++
		expect(msg.seq).toBe(parts.length)
		parts.push(Buffer.from(msg.data, 'base64'))
		if (parts.length < msg.count) return
		const whole = Buffer.concat(parts.splice(0))
		expect(whole.length).toBe(msg.bytes)
		const inner = JSON.parse(whole.toString()) as Msg
		ServerMessage.parse(inner)
		inbox.push(inner)
	})
	let reason = ''
	const closed = new Promise<number>((resolve) =>
		ws.once('close', (code, why) => {
			reason = why.toString()
			resolve(code)
		}),
	)
	await once(ws, 'open', { signal: AbortSignal.timeout(5000) })
	let read = 0
	const send = (m: unknown) => ws.send(JSON.stringify(m))
	const take = async () => {
		await vi.waitFor(() => expect(inbox.length).toBeGreaterThan(read), { timeout: 8000 })
		return inbox[read++]!
	}
	return {
		ws,
		inbox,
		send,
		take,
		frames: () => frames,
		// descarta lo que llegue durante un momento (p. ej. el `vars replace` de una resincronización)
		async drain() {
			await sleep(400)
			const rest = inbox.slice(read)
			read = inbox.length
			return rest
		},
		async nothingMore() {
			await sleep(300)
			expect(inbox.slice(read)).toEqual([])
		},
		close: () =>
			Promise.race([
				closed.then((code) => ({ code, reason })),
				sleep(5000).then(() => Promise.reject(new Error('el socket no se cerró'))),
			]),
	}
}
type Device = Awaited<ReturnType<typeof device>>

const hello = (
	deviceId: string,
	o: { boot?: number; have?: unknown; limits?: object; items?: string[]; ext?: number } = {},
) => ({
	type: 'hello',
	protocol: 2,
	deviceId: deviceId.toLowerCase(),
	boot: o.boot ?? 111,
	fw: '2.0.0',
	display: { w: 172, h: 320, rot: 0, fps: 20, buttons: 1, touch: false },
	caps: {
		items: o.items ?? ['pixels', 'sprite', 'line', 'rect', 'circle', 'ellipse', 'arc', 'poly', 'path', 'text', 'image'],
		fonts: ['mono', 'sans', 'pixel'],
		fmts: ['idx', 'rgb'],
		...(o.ext !== undefined && { ext: o.ext }),
	},
	limits: { tpl: 65536, msg: 1048576, assets: 1048576, vars: 128, nodes: 4096, keys: 512, ...o.limits },
	have: o.have ?? { tpl: null, assets: {} },
})
const ackTemplate = (dev: Device, m: Msg, ok = true) =>
	dev.send({ type: 'ack', of: 'template', rev: m.rev, ok, ...(!ok && { reason: 'storage_failed' }) })
const ackAsset = (dev: Device, m: Msg) => dev.send({ type: 'ack', of: 'asset', id: m.id, ok: true })

// hello y sincronización completa sin assets
async function synced(dev: Device, deviceId: string, o: Parameters<typeof hello>[1] = {}) {
	dev.send(hello(deviceId, o))
	const tpl = await dev.take()
	expect(tpl.type).toBe('template')
	ackTemplate(dev, tpl)
	expect(await dev.take()).toMatchObject({ type: 'vars', mode: 'replace' })
	return tpl
}

const png = (w: number, h: number, color: (x: number, y: number) => number[]) => {
	const img = new PNG({ width: w, height: h })
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) img.data.set(color(x, y), (y * w + x) * 4)
	return PNG.sync.write(img)
}
const icon = () => png(8, 16, (x, y) => (x < 4 ? [255, 0, 0, 255] : [0, 0, 0, y < 8 ? 0 : 255]))
const noise = () => png(160, 100, () => [...randomBytes(3), 255])

const upload = (agent: request.Agent, path: string, id: string, body: Buffer, query = '') =>
	agent.put(`${path}/assets/${id}${query}`).set('content-type', 'image/png').send(body)

const scene: TemplateV2 = {
	id: 'escena',
	vars: { ventas: 0 },
	layers: [
		{
			id: 'base',
			items: [
				{ type: 'image', asset: 'icono', x: 0, y: 0 },
				{ type: 'image', asset: 'foto', x: 0, y: 100 },
				{ type: 'text', x: 4, y: 250, text: 'Ventas: {ventas}' },
			],
		},
	],
}

describe('MDP2 alta y REST', () => {
	it('las pantallas nuevas nacen en 2 con una plantilla que enseña el nombre, aunque lleve llaves', async () => {
		const { agent, d, path } = await setup('Caja {1} \\n}')
		expect(d).toMatchObject({ protocol: 2, activeTemplateId: 'inicio' })
		const detail = (await agent.get(path).expect(200)).body
		expect(detail).toMatchObject({ protocol: 2, version: 1, vars: {}, assets: [], info: null })
		expect(detail.rev).toBe(templateRev(detail.template))
		const validated = await agent.post(`${path}/validate`).send(detail.template).expect(200)
		expect(validated.body).toMatchObject({ ok: true, issues: [], stats: { elements: 2 } })
	})

	it('plantillas: 422 con issues, 413 con issues, versión y rev del servidor, y máximo 100', async () => {
		const { agent, path } = await setup()
		const bad = { id: 'x', layers: [{ id: 'a', items: [{ type: 'rect', x: '=(1', w: 1, h: 1 }] }] }
		const r = await agent.put(`${path}/template`).send(bad).expect(422)
		expect(r.body).toMatchObject({ error: 'invalid_template' })
		expect(r.body.issues[0]).toMatchObject({ path: '/layers/0/items/0/x', code: 'expr_syntax' })
		expect((await agent.post(`${path}/validate`).send(bad).expect(200)).body.ok).toBe(false)
		const ghost = await agent.put(`${path}/template`).send(scene).expect(422)
		expect(ghost.body.issues.map((i: Msg) => i.code)).toContain('unknown_asset')

		const big = await agent
			.put(`${path}/template`)
			.send({ id: 'x', layers: [], vars: { a: 'x'.repeat(70_000) } })
			.expect(413)
		expect(big.body.issues[0]).toMatchObject({ path: '', code: 'limit' })

		const empty = (id: string) => ({ id, layers: [] })
		const first = await agent.put(`${path}/template`).send(empty('t1')).expect(200)
		const again = await agent.put(`${path}/template`).send(empty('t1')).expect(200)
		expect([first.body.version, again.body.version]).toEqual([1, 2])
		expect(again.body.rev).toBe(first.body.rev)
		for (let i = 2; i <= 99; i++)
			await agent
				.put(`${path}/template`)
				.send(empty(`t${i}`))
				.expect(200)
		const over = await agent.put(`${path}/template`).send(empty('t100')).expect(422) // inicio + 99
		expect(over.body).toMatchObject({ error: 'quota_exceeded', issues: [{ code: 'limit' }] })
		await agent.put(`${path}/template`).send(empty('t1')).expect(200) // reutilizar un id no cuenta
		await agent.patch(path).send({ activeTemplateId: 't2' }).expect(200)
		await agent.delete(`${path}/templates/t1`).expect(204)
		expect((await agent.get(path).expect(200)).body).toMatchObject({ activeTemplateId: 't2', version: 1 })
	})

	it('rutas 1.x sobre una 2.x y al revés → 409 protocol_mismatch sin tocar nada', async () => {
		const { agent, path } = await setup()
		const before = (await agent.get(path).expect(200)).body
		const v1 = { id: 'inicio', version: 9, elements: [], actions: [] }
		expect((await agent.put(`${path}/templates/inicio`).send(v1).expect(409)).body.error).toBe('protocol_mismatch')
		await agent.put(`${path}/template`).send(v1).expect(422)
		expect((await agent.get(path).expect(200)).body).toEqual(before)

		const old = await agent.post(api('/displays')).send({ deviceId: hw(), name: 'Vieja', protocol: 1 }).expect(201)
		expect(old.body.protocol).toBeUndefined()
		const p1 = api(`/displays/${old.body.deviceId}`)
		for (const call of [
			agent.patch(`${p1}/vars`).send({ a: 1 }),
			agent.post(`${p1}/validate`).send(scene),
			agent.post(`${p1}/events`).send({ name: 'x' }),
			agent.post(`${p1}/commands`).send({ op: 'info' }),
			agent.get(`${p1}/assets`),
			upload(agent, p1, 'icono', icon()),
		])
			expect((await call.expect(409)).body.error).toBe('protocol_mismatch')
	})

	it('vars: merge, null borra, reemplazo y topes', async () => {
		const { agent, path } = await setup()
		const patch = (body: object) => agent.patch(`${path}/vars`).send(body)
		await patch({ a: 1, b: 'x' }).expect(200, { vars: { a: 1, b: 'x' } })
		await patch({ a: null, c: true }).expect(200, { vars: { b: 'x', c: true } })
		await agent
			.put(`${path}/data`)
			.send({ z: 2 })
			.expect(200, { vars: { z: 2 } })
		const bad = await patch({ 'Mal Nombre': 1 }).expect(422)
		expect(bad.body).toMatchObject({ error: 'invalid_vars', issues: [{ code: 'bad_id' }] })
		await patch(Object.fromEntries(Array.from({ length: 128 }, (_, i) => [`v${i}`, i]))).expect(422) // 129 con z
		expect((await agent.get(path).expect(200)).body.vars).toEqual({ z: 2 })
	})

	it('cuotas: 20 pantallas por usuario y 60 subidas por minuto', async () => {
		const { agent, path } = await setup()
		const create = () => agent.post(api('/displays')).send({ deviceId: hw(), name: 'n' })
		for (let i = 1; i < 20; i++) await create().expect(201)
		expect((await create().expect(422)).body).toMatchObject({ error: 'quota_exceeded', issues: [{ code: 'limit' }] })
		let status = 200
		for (let i = 0; i < 121 && status !== 429; i++) status = (await upload(agent, path, 'icono', icon())).status
		expect(status).toBe(429)
	}, 120_000) // 60 conversiones de imagen: en CI no caben en los 30 s

	it('desactivar, renombrar y guardar sin activar: lo desactivado ni se envía ni ocupa cuota', async () => {
		const { agent, path } = await setup()
		await upload(agent, path, 'icono', icon())
		const withIcon = { id: 'foto', layers: [{ id: 'a', items: [{ type: 'image', asset: 'icono', x: 0, y: 0 }] }] }

		// sin activar: se guarda y la pantalla sigue con la que tenía
		const saved = await agent.put(`${path}/template?activate=false`).send(withIcon).expect(200)
		expect(saved.body.activeTemplateId).not.toBe('foto')
		expect(saved.body.templates).toContainEqual(expect.objectContaining({ id: 'foto', enabled: true }))

		// renombrar una imagen usada rompería la plantilla
		await agent.patch(`${path}/assets/icono`).send({ id: 'logo' }).expect(409)

		await agent.patch(`${path}/templates/foto`).send({ enabled: false }).expect(200)
		await agent.patch(path).send({ activeTemplateId: 'foto' }).expect(422)
		await agent.patch(`${path}/templates/foto`).send({ enabled: true }).expect(200)
		await agent.patch(path).send({ activeTemplateId: 'foto' }).expect(200)
		// la activa y sus imágenes no se desactivan
		await agent.patch(`${path}/templates/foto`).send({ enabled: false }).expect(409)
		await agent.patch(`${path}/assets/icono`).send({ enabled: false }).expect(409)

		await agent.patch(path).send({ activeTemplateId: 'inicio' }).expect(200)
		const off = await agent.patch(`${path}/assets/icono`).send({ enabled: false }).expect(200)
		expect(off.body.enabled).toBe(false)
		// para una plantilla, una imagen desactivada no está
		const gone = await agent.put(`${path}/template`).send(withIcon).expect(422)
		expect(gone.body.issues.map((i: Msg) => i.code)).toContain('unknown_asset')

		await agent.patch(`${path}/templates/foto`).send({ enabled: false }).expect(200)
		await agent.delete(`${path}/templates/foto`).expect(204)
		const renamed = await agent.patch(`${path}/assets/icono`).send({ id: 'logo', enabled: true }).expect(200)
		expect(renamed.body).toMatchObject({ id: 'logo', enabled: true })
		await agent.patch(`${path}/assets/nada`).send({ enabled: false }).expect(404)
	})

	it('cuotas de assets: 32 por pantalla, 1 MB por pantalla y 20 MB por usuario', async () => {
		const { d, id: ownerId, agent } = await setup()
		const put = (displayId: string, assetId: string, bytes: number) =>
			s.c.displays.v2.assets.put(
				ownerId,
				displayId,
				{
					id: assetId,
					hash: '0'.repeat(16),
					fmt: 'rgb',
					z: 'none',
					w: 1,
					h: 1,
					n: 1,
					bytes,
					data: Buffer.alloc(0),
				},
				{ count: 32, displayBytes: 1024, userBytes: 1536 },
			)
		for (let i = 0; i < 32; i++) await put(d.id, `a${i}`, 1)
		await expect(put(d.id, 'otro', 1)).rejects.toMatchObject({ status: 422, code: 'quota_exceeded' })
		await put(d.id, 'a0', 993) // sustituir no cuenta lo anterior: 31 + 993 = 1024
		await expect(put(d.id, 'a1', 2)).rejects.toMatchObject({ status: 413 })
		const other = (await agent.post(api('/displays')).send({ deviceId: hw(), name: 'dos' }).expect(201)).body
		await put(other.id, 'b', 512)
		await expect(put(other.id, 'c', 1)).rejects.toMatchObject({ status: 413, message: /20 MB/ })
	})

	it('otro usuario no ve ni toca nada (404), y los anónimos 401', async () => {
		const { agent, path } = await setup()
		await upload(agent, path, 'icono', icon()).expect(200)
		const other = (await user()).agent
		for (const call of [
			other.get(path),
			other.get(`${path}/assets`),
			other.get(`${path}/assets/icono/preview.png`),
			other.delete(`${path}/assets/icono`),
			upload(other, path, 'icono', icon()),
			other.put(`${path}/template`).send(scene),
			other.post(`${path}/validate`).send(scene),
			other.patch(`${path}/vars`).send({ a: 1 }),
			other.post(`${path}/events`).send({ name: 'x' }),
			other.get(`${path}/events`),
			other.post(`${path}/commands`).send({ op: 'reboot' }),
		])
			await call.expect(404)
		await request(s.url).put(`${path}/assets/icono`).set('content-type', 'image/png').send(icon()).expect(401)
		expect((await agent.get(`${path}/assets`).expect(200)).body).toHaveLength(1)
	})

	it('imágenes: conversión, miniatura, borrado e imágenes hostiles', async () => {
		const { agent, path } = await setup()
		const ok = await upload(agent, path, 'icono', icon(), '?frames=2').expect(200)
		expect(ok.body).toMatchObject({ id: 'icono', fmt: 'idx', w: 8, h: 8, n: 2 })
		const thumb = await agent.get(`${path}/assets/icono/preview.png`).expect('content-type', 'image/png').expect(200)
		expect(PNG.sync.read(thumb.body)).toMatchObject({ width: 8, height: 16 })

		const jpegLike = await upload(agent, path, 'foto', noise(), '?w=40&h=40&fit=cover').expect(200)
		expect(jpegLike.body).toMatchObject({ fmt: 'rgb', w: 40, h: 40, n: 1 })

		const header = (w: number, h: number) => {
			const b = Buffer.from(icon())
			b.writeUInt32BE(w, 16)
			b.writeUInt32BE(h, 20)
			return b
		}
		const huge = await upload(agent, path, 'x', header(100_000, 100_000)).expect(413)
		expect(huge.body.issues[0]).toMatchObject({ code: 'limit', path: '' })
		const corrupt = await upload(agent, path, 'x', icon().subarray(0, 45)).expect(422)
		expect(corrupt.body.issues[0].code).toBe('bad_value')
		await upload(agent, path, 'x', Buffer.from('no soy una imagen')).expect(422)
		await upload(agent, path, 'x', Buffer.alloc(8 * 1024 * 1024 + 1)).expect(413)
		await upload(agent, path, 'MAL', icon()).expect(422)
		await agent.put(`${path}/assets/x`).send({ no: 'imagen' }).expect(415)
		// fuera de la subida, un cuerpo que no es JSON sigue siendo 415
		await agent.put(`${path}/template`).set('content-type', 'image/png').send(icon()).expect(415)

		await agent.delete(`${path}/assets/foto`).expect(204)
		await agent.delete(`${path}/assets/foto`).expect(404)
		expect((await agent.get(`${path}/assets`).expect(200)).body.map((a: Msg) => a.id)).toEqual(['icono'])
	})
})

describe('MDP2 /ws/device', () => {
	it('sincroniza plantilla, assets (con frag) y vars; y sigue en tiempo real', async () => {
		const { agent, d, path, tok } = await setup()
		await upload(agent, path, 'icono', icon(), '?frames=2').expect(200)
		await upload(agent, path, 'foto', noise()).expect(200)
		await agent.put(`${path}/template`).send(scene).expect(200)
		await agent.patch(`${path}/vars`).send({ ventas: 3 }).expect(200)

		const dev = await device(tok.token)
		dev.send(hello(d.deviceId))
		const tpl = await dev.take()
		expect(tpl).toMatchObject({ type: 'template', template: scene, rev: templateRev(scene) })
		// sin ack de la plantilla no hay vars ni assets; lo escrito entretanto se aplica después
		await agent.patch(`${path}/vars`).send({ ventas: 4 }).expect(200)
		await dev.nothingMore()
		ackTemplate(dev, tpl)

		const assets: Msg[] = []
		for (let i = 0; i < 2; i++) {
			const a = await dev.take()
			expect(a.type).toBe('asset')
			expect(verifyAsset(a as never)).toEqual([])
			assets.push(a)
			ackAsset(dev, a)
		}
		expect(assets.map((a) => a.id)).toEqual(['icono', 'foto'])
		expect(decodeAsset(assets[1] as never).rgb565).toHaveLength(160 * 100)
		expect(dev.frames()).toBeGreaterThan(1)
		expect(await dev.take()).toEqual({ type: 'vars', mode: 'replace', v: { ventas: 4 } })
		await dev.drain()
		expect((await agent.get(path).expect(200)).body).toMatchObject({ online: true, info: { fw: '2.0.0' } })

		await agent.patch(`${path}/vars`).send({ ventas: 5 }).expect(200)
		expect(await dev.take()).toEqual({ type: 'vars', mode: 'set', v: { ventas: 5 } })
		await agent.patch(`${path}/vars`).send({ ventas: null }).expect(200)
		expect(await dev.take()).toEqual({ type: 'vars', mode: 'set', v: { ventas: null } })
		await agent.put(`${path}/vars`).send({ ventas: 9 }).expect(200)
		expect(await dev.take()).toEqual({ type: 'vars', mode: 'replace', v: { ventas: 9 } })

		// need: solo lo de la plantilla activa, y una vez cada 30 s
		dev.send({ type: 'need', what: 'asset', id: 'nada' })
		await dev.nothingMore()
		dev.send({ type: 'need', what: 'asset', id: 'icono' })
		const again = await dev.take()
		expect(again).toMatchObject({ type: 'asset', id: 'icono' })
		ackAsset(dev, again)
		expect((await dev.take()).type).toBe('vars')
		dev.send({ type: 'need', what: 'asset', id: 'icono' })
		await dev.nothingMore()

		// eventos y comandos del servidor
		await agent
			.post(`${path}/events`)
			.send({ name: 'venta', v: { ventas: 10 } })
			.expect(202)
		expect(await dev.take()).toEqual({ type: 'event', name: 'venta', v: { ventas: 10 } })
		await agent.post(`${path}/commands`).send({ op: 'tz', offset: -18000 }).expect(202)
		expect(await dev.take()).toEqual({ type: 'cmd', op: 'tz', offset: -18000 })
		// el comando 1.x (lo usan los programas) se traduce
		await agent.post(`${path}/commands`).send({ type: 'display.brightness', percent: 30 }).expect(202)
		expect(await dev.take()).toEqual({ type: 'cmd', op: 'brightness', percent: 30 })
		await agent.post(`${path}/commands`).send({ op: 'ota' }).expect(422)

		dev.send({ type: 'info', heap: 1000, uptime: 5, errors: 2, fps: 20, rssi: -60 })
		await vi.waitFor(async () =>
			expect((await agent.get(path).expect(200)).body.info).toMatchObject({ fw: '2.0.0', heap: 1000, errors: 2 }),
		)

		// reconexión con todo en caché: solo las vars
		dev.ws.close()
		const have = {
			tpl: { id: 'escena', rev: tpl.rev },
			assets: Object.fromEntries(assets.map((a) => [a.id, a.hash])),
		}
		const next = await device(tok.token)
		next.send(hello(d.deviceId, { have }))
		expect(await next.take()).toEqual({ type: 'vars', mode: 'replace', v: { ventas: 9 } })
		await next.nothingMore()
		next.ws.close()
		await vi.waitFor(async () => expect((await agent.get(path).expect(200)).body.online).toBe(false))
		await agent.post(`${path}/events`).send({ name: 'venta' }).expect(409)
		await agent.post(`${path}/commands`).send({ op: 'info' }).expect(409)
	})

	it('un ack ok:false no bloquea y queda en info; lo que la pantalla no admite no se envía', async () => {
		const { agent, d, path, tok } = await setup()
		const dev = await device(tok.token)
		dev.send(hello(d.deviceId))
		ackTemplate(dev, await dev.take(), false)
		expect((await dev.take()).type).toBe('vars')
		await vi.waitFor(async () =>
			expect((await agent.get(path).expect(200)).body.info.problems).toMatchObject([{ code: 'storage_failed' }]),
		)
		dev.ws.close()

		const poor = await device(tok.token)
		poor.send(hello(d.deviceId, { items: ['rect'] }))
		expect((await poor.take()).type).toBe('vars')
		await poor.nothingMore()
		await vi.waitFor(async () =>
			expect((await agent.get(path).expect(200)).body.info.problems[0].code).toBe('unsupported_by_device'),
		)
		// y el autor recibe el error al guardar
		const text = { id: 't', layers: [{ id: 'a', items: [{ type: 'text', text: 'hola' }] }] }
		const r = await agent.put(`${path}/template`).send(text).expect(422)
		expect(r.body.issues[0].code).toBe('unsupported_by_device')
		poor.ws.close()
	})

	it('evento → ack y guardado; reintento sin duplicar; otro boot abre época nueva; data acotada', async () => {
		const { agent, d, path, tok } = await setup()
		let dev = await device(tok.token)
		await synced(dev, d.deviceId, { boot: 1 })
		const event = (id: number, data: object = {}) => ({ type: 'event', id, name: 'boton', data, uptime: 10 })
		const ack = (id: number) => ({ type: 'ack', of: 'event', id })
		dev.send(event(5, { n: 1, $where: 2, 'a.b': 3 }))
		expect(await dev.take()).toEqual(ack(5))
		dev.send(event(5))
		expect(await dev.take()).toEqual(ack(5))
		dev.send(event(4))
		expect(await dev.take()).toEqual(ack(4))
		dev.ws.close()

		dev = await device(tok.token) // misma época tras reconectar
		await synced(dev, d.deviceId, { boot: 1 })
		dev.send(event(5))
		expect(await dev.take()).toEqual(ack(5))
		dev.ws.close()

		dev = await device(tok.token) // reinicio: boot nuevo, los ids vuelven a empezar
		await synced(dev, d.deviceId, { boot: 2 })
		dev.send(event(1))
		expect(await dev.take()).toEqual(ack(1))

		const events = (await agent.get(`${path}/events`).expect(200)).body
		expect(events.map((e: Msg) => [e.boot, e.id, e.data])).toEqual([
			[2, 1, {}],
			[1, 5, { n: 1 }],
		])
		dev.ws.close()
	})

	it('inundación: lo que pasa del cubo se descarta sin ack y la conexión sigue', async () => {
		const { d, tok } = await setup()
		const dev = await device(tok.token)
		await synced(dev, d.deviceId)
		for (let id = 1; id <= 300; id++) dev.send({ type: 'event', id, name: 'x', data: {}, uptime: 1 })
		// con la máquina cargada los ~40 ack no caben en la pausa fija de drain
		await vi.waitFor(() => expect(dev.inbox.length).toBeGreaterThanOrEqual(2 + 35), { timeout: 8000 })
		const acks = (await dev.drain()).length
		expect(acks).toBeGreaterThanOrEqual(35)
		expect(acks).toBeLessThan(100)
		await sleep(300)
		dev.send({ type: 'event', id: 1000, name: 'x', data: {}, uptime: 1 })
		expect(await dev.take()).toEqual({ type: 'ack', of: 'event', id: 1000 })
		dev.ws.close()
	})

	it('protocol_mismatch en los dos sentidos, y cierres de un hello inválido', async () => {
		const { agent, d, tok } = await setup()
		const v1Hello = {
			type: 'device.hello',
			protocol: 1,
			deviceId: d.deviceId,
			display: { width: 172, height: 320 },
		}
		let dev = await device(tok.token)
		dev.send(v1Hello)
		expect(await dev.close()).toEqual({ code: 1008, reason: 'protocol_mismatch' })

		const old = (await agent.post(api('/displays')).send({ deviceId: hw(), name: 'v', protocol: 1 }).expect(201)).body
		dev = await device((await token(agent, ['display:connect'], old.id)).token)
		dev.send(hello(old.deviceId))
		expect(await dev.close()).toEqual({ code: 1008, reason: 'protocol_mismatch' })

		for (const bad of [{ ...hello(d.deviceId), protocol: 3 }, hello('md-000000000000'), { type: 'hello' }]) {
			dev = await device(tok.token)
			dev.send(bad)
			expect((await dev.close()).code).toBe(1008)
		}
	})

	it('una sola conexión: el hello nuevo cierra la anterior; revocar y borrar cierran', async () => {
		const { agent, d, path, tok } = await setup()
		const first = await device(tok.token)
		await synced(first, d.deviceId)
		const second = await device(tok.token)
		await synced(second, d.deviceId)
		expect(await first.close()).toEqual({ code: 1008, reason: 'otra conexión' })
		await agent.patch(`${path}/vars`).send({ a: 1 }).expect(200)
		expect(await second.take()).toMatchObject({ type: 'vars', v: { a: 1 } })

		const silent = await device(tok.token) // abierto sin hello: también se cierra
		await agent.delete(api(`/tokens/${tok.id}`)).expect(204)
		expect(await second.close()).toEqual({ code: 1008, reason: 'token revocado' })
		expect((await silent.close()).reason).toBe('token revocado')

		const tok2 = await token(agent, ['display:connect'], d.id)
		const third = await device(tok2.token)
		await synced(third, d.deviceId)
		await agent.delete(path).expect(204)
		expect(await third.close()).toEqual({ code: 1008, reason: 'unlinked' })
		expect(await s.c.redis.exists(`mdp2:${d.id}`)).toBe(0)
	})
})

type Hit = { path: string; signature: string; body: string }
const hits: Hit[] = []
const hitsOn = (path: string) => hits.filter((h) => h.path === path)

describe('MDP2 webhooks', () => {
	const receiver = http.createServer((req, res) => {
		let body = ''
		req.on('data', (c) => (body += c))
		req.on('end', () => {
			hits.push({ path: req.url!, signature: String(req.headers['x-md-signature']), body })
			const json = (o: object) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o))
			if (req.url === '/ok') return json({ vars: { ventas: 7 } })
			if (req.url === '/mala') return json({ vars: { 'Mal Nombre': 1 } })
			if (req.url === '/enorme') return json({ vars: { ventas: 1 }, relleno: 'x'.repeat(5000) })
			if (req.url === '/redirige') return res.writeHead(302, { location: 'https://hook.test/secreto' }).end()
			if (req.url === '/lenta') return res.writeHead(200).write('{')
			if (req.url === '/muda') return
			res.writeHead(500).end()
		})
	})
	beforeAll(async () => {
		await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r))
		net.port = (receiver.address() as AddressInfo).port
	})
	afterAll(() => {
		receiver.closeAllConnections()
		receiver.close()
	})

	const url = (path: string) => `https://hook.test${path}`
	const event = (id: number, name = 'boton') => ({ type: 'event', id, name, data: { n: 1 }, uptime: 1 })

	it('entrega firmada; la respuesta actualiza las vars; el secreto se ve una sola vez', async () => {
		const { agent, d, path, tok } = await setup()
		const hooks = [{ event: 'boton', url: url('/ok') }]
		const put = await agent.put(`${path}/hooks`).send(hooks).expect(200)
		const secret = put.body[0].secret as string
		expect(secret).toMatch(/^whsec_[\w-]{43}$/)
		await agent.get(`${path}/hooks`).expect(200, hooks)
		await agent.put(`${path}/hooks`).send(hooks).expect(200, hooks) // ya estaba: conserva el secreto sin enseñarlo
		const stored = await s.c.pool.query('select sign_secret_enc as secret_enc from display_actions where display_id = $1', [d.id])
		expect(stored.rows).toHaveLength(1)
		expect(stored.rows[0].secret_enc).not.toContain(secret.slice(6))

		const dev = await device(tok.token)
		await synced(dev, d.deviceId)
		dev.send(event(1, 'otro')) // sin webhook
		expect(await dev.take()).toMatchObject({ type: 'ack', id: 1 })
		dev.send(event(2))
		expect(await dev.take()).toMatchObject({ type: 'ack', id: 2 })
		expect(await dev.take()).toEqual({ type: 'vars', mode: 'set', v: { ventas: 7 } })
		expect((await agent.get(path).expect(200)).body.vars).toEqual({ ventas: 7 })

		expect(hitsOn('/ok')).toHaveLength(1)
		const { signature, body } = hitsOn('/ok')[0]!
		const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(signature)!
		expect(v1).toBe(createHmac('sha256', secret).update(`${t}.2.${body}`).digest('hex'))
		expect(JSON.parse(body)).toEqual({ display: d.deviceId, name: 'boton', data: { n: 1 }, id: 2, ts: Number(t) })

		await agent.put(`${path}/hooks`).send([]).expect(200, [])
		dev.send(event(3))
		await dev.take()
		await dev.nothingMore()
		expect(hitsOn('/ok')).toHaveLength(1)
		dev.ws.close()
	})

	it('destinos prohibidos al configurar: 422 con el mismo mensaje, sin decir por qué', async () => {
		const { agent, path } = await setup()
		net.dns.set('interno.test', '10.0.0.5').set('meta.test', '169.254.169.254').set('bucle.test', '127.0.0.1')
		const bad = [
			'no es una url',
			'http://hook.test/',
			'https://hook.test:8443/',
			'https://u:p@hook.test/',
			...['127.0.0.1', '2130706433', '0.0.0.0', '10.0.0.1', '172.16.0.1', '192.168.1.1'].map((h) => `https://${h}/`),
			...['169.254.169.254', '100.64.0.1', '192.0.2.1', '224.0.0.1'].map((h) => `https://${h}/`),
			...['[::1]', '[::]', '[fe80::1]', '[fd00:ec2::254]', '[::ffff:10.0.0.1]', '[::ffff:127.0.0.1]'].map(
				(h) => `https://${h}/`,
			),
			...['[::127.0.0.1]', '[64:ff9b::7f00:1]', '[2002:7f00:1::]', '[2001:db8::1]'].map((h) => `https://${h}/`),
			'https://localhost/',
			'https://interno.test/',
			'https://meta.test/',
			'https://bucle.test/',
			'https://no-existe.test/',
		]
		const messages = new Set<string>()
		for (const u of bad) {
			const r = await agent.put(`${path}/hooks`).send([{ event: 'boton', url: u }])
			expect(r.status, u).toBe(422)
			expect(r.body.issues[0].path, u).toBe('/0/url')
			messages.add(JSON.stringify(r.body))
		}
		expect(messages.size).toBe(1)
		await agent.get(`${path}/hooks`).expect(200, [])
		for (const ip of ['8.8.8.8', '2606:4700:4700::1111']) expect(isForbiddenWebhookIp(ip), ip).toBe(false)

		const six = Array.from({ length: 6 }, (_, i) => ({ event: `e${i}`, url: url('/ok') }))
		for (const body of [six, [six[0], six[0]], [{ event: 'Mal', url: url('/ok') }], {}])
			await agent
				.put(`${path}/hooks`)
				.send(body as object)
				.expect(422)
	})

	it('rebinding: se vuelve a comprobar en la conexión de cada entrega', async () => {
		net.dns.set('rebind.test', '93.184.215.14')
		expect(await webhookSender.allows('https://rebind.test/')).toBe(true)
		for (const ip of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '::ffff:192.168.0.1']) {
			net.dns.set('rebind.test', ip)
			await expect(webhookSender.post('https://rebind.test/', {}, '{}'), ip).rejects.toThrow('destino no permitido')
		}
		await expect(webhookSender.post('https://localhost/', {}, '{}')).rejects.toThrow('destino no permitido')
	})

	it('sin redirecciones, respuesta ≤4 KB y 5 s en total', async () => {
		const post = (path: string) => webhookSender.post(url(path), {}, '{}')
		await expect(post('/redirige')).rejects.toThrow('302')
		expect(hitsOn('/secreto')).toHaveLength(0)
		await expect(post('/enorme')).rejects.toThrow('demasiado grande')
		const started = Date.now()
		await Promise.all([expect(post('/lenta')).rejects.toThrow(), expect(post('/muda')).rejects.toThrow()])
		expect(Date.now() - started).toBeGreaterThan(4500)
		expect(Date.now() - started).toBeLessThan(8000)
	})

	it('respuestas inválidas no tocan las vars; circuito abierto tras 5 fallos; el socket sigue vivo', async () => {
		const { agent, d, path, tok } = await setup()
		const put = await agent
			.put(`${path}/hooks`)
			.send([
				{ event: 'mala', url: url('/mala') },
				{ event: 'boton', url: url('/falla') },
			])
			.expect(200)
		expect(put.body).toHaveLength(2)
		const dev = await device(tok.token)
		await synced(dev, d.deviceId)
		const send = async (id: number, name: string) => {
			dev.send(event(id, name))
			expect(await dev.take()).toEqual({ type: 'ack', of: 'event', id })
		}
		await send(1, 'mala')
		await vi.waitFor(() => expect(hitsOn('/mala')).toHaveLength(1))
		for (let id = 2; id <= 8; id++) {
			await send(id, 'boton')
			await sleep(100)
		}
		expect(hitsOn('/falla')).toHaveLength(5)
		await dev.nothingMore()
		expect((await agent.get(path).expect(200)).body.vars).toEqual({})
		dev.ws.close()
	})

	it('aislamiento: otro usuario y el token de la pantalla no ven ni tocan los webhooks', async () => {
		const { agent, path, tok, d } = await setup()
		const hooks = [{ event: 'boton', url: url('/ok') }]
		await agent.put(`${path}/hooks`).send(hooks).expect(200)
		const other = (await user()).agent
		await other.get(`${path}/hooks`).expect(404)
		await other.put(`${path}/hooks`).send([]).expect(404)
		await request(s.url).get(`${path}/hooks`).set(bearer(tok.token)).expect(404)
		await request(s.url).put(`${path}/hooks`).set(bearer(tok.token)).send([]).expect(404)
		await request(s.url).get(`${path}/hooks`).expect(401)
		const write = await token(agent, ['displays:write'], d.id)
		await request(s.url).get(`${path}/hooks`).set(bearer(write.token)).expect(200, hooks)
		const old = (await agent.post(api('/displays')).send({ deviceId: hw(), name: 'v', protocol: 1 }).expect(201)).body
		await agent.get(api(`/displays/${old.deviceId}/hooks`)).expect(409)
	})
})

describe('MDP2 ritmo de reconexión', () => {
	it('un hello de más cierra con 1013 sin echar a la sincronizada; 1.x no tiene tope', async () => {
		const { agent, d, tok } = await setup()
		let live = await device(tok.token)
		await synced(live, d.deviceId)
		let accepted = 1
		let rejected: { code: number; reason: string } | undefined
		// hasta 21: la ventana fija puede cambiar de minuto a mitad
		while (!rejected && accepted <= 21) {
			const next = await device(tok.token)
			next.send(hello(d.deviceId))
			const first = await Promise.race([next.take(), next.close()])
			if ('type' in first) {
				accepted++
				live = next
			} else rejected = first
		}
		expect(rejected).toEqual({ code: 1013, reason: 'demasiadas reconexiones' })
		expect(accepted).toBeGreaterThanOrEqual(10)
		expect(accepted).toBeLessThanOrEqual(20)
		await sleep(200)
		expect(live.ws.readyState).toBe(WebSocket.OPEN)
		live.ws.close()

		const old = (await agent.post(api('/displays')).send({ deviceId: hw(), name: 'v', protocol: 1 }).expect(201)).body
		const oldTok = await token(agent, ['display:connect'], old.id)
		for (let i = 0; i < 25; i++) {
			const ws = new WebSocket(`${s.url.replace('http', 'ws')}/ws/device`, { headers: bearer(oldTok.token) })
			await once(ws, 'open')
			const display = { width: 172, height: 320 }
			ws.send(JSON.stringify({ type: 'device.hello', protocol: 1, deviceId: old.deviceId, display }))
			await once(ws, 'message', { signal: AbortSignal.timeout(5000) }) // la plantilla: el hello se atendió
			ws.close()
		}
	})
})

describe('MDP2 endurecimiento', () => {
	it('la conexión reemplazada a medias no pisa la ficha de la nueva con sus «problemas»', async () => {
		const { agent, d, path, tok } = await setup()
		await upload(agent, path, 'icono', icon()).expect(200)
		const items = [{ type: 'image', asset: 'icono', x: 0, y: 0 }]
		await agent
			.put(`${path}/template`)
			.send({ id: 't', layers: [{ id: 'a', items }] })
			.expect(200)

		const first = await device(tok.token)
		first.send(hello(d.deviceId, { boot: 1 }))
		ackTemplate(first, await first.take())
		expect((await first.take()).type).toBe('asset') // sin ack: se queda a medias

		const second = await device(tok.token)
		second.send(hello(d.deviceId, { boot: 2 }))
		ackTemplate(second, await second.take())
		ackAsset(second, await second.take())
		expect((await second.take()).type).toBe('vars')
		await first.close()
		await sleep(300)
		const { info } = (await agent.get(path).expect(200)).body
		expect(info.boot).toBe(2)
		expect(info.problems).toBeUndefined()
		second.ws.close()
	})

	it('borrar una variable llamada «constructor» llega a la pantalla como null', async () => {
		const { agent, d, path, tok } = await setup()
		const dev = await device(tok.token)
		await synced(dev, d.deviceId)
		await agent.patch(`${path}/vars`).send({ constructor: 1 }).expect(200)
		expect(await dev.take()).toEqual({ type: 'vars', mode: 'set', v: { constructor: 1 } })
		await agent.patch(`${path}/vars`).send({ constructor: null }).expect(200)
		expect(await dev.take()).toStrictEqual({ type: 'vars', mode: 'set', v: { constructor: null } })
		dev.ws.close()
	})

	it('los ack que nadie espera no inundan el registro', async () => {
		const { d, tok } = await setup()
		let warns = 0
		const quiet = { debug() {}, info() {}, error() {}, warn: () => void warns++ }
		const spy = vi.spyOn(s.c.logger, 'child').mockReturnValue(quiet as never)
		const dev = await device(tok.token).finally(() => spy.mockRestore())
		await synced(dev, d.deviceId)
		for (let i = 0; i < 500; i++) dev.send({ type: 'ack', of: 'asset', id: 'x', ok: false })
		await sleep(500)
		expect(warns).toBeGreaterThan(0)
		expect(warns).toBeLessThan(80)
		dev.ws.close()
	})

	it('un usuario no acapara los workers: dos trabajos a la vez y los demás, 429', async () => {
		const a = await setup()
		const b = await setup()
		const preview = (u: typeof a) => u.agent.post(`${u.path}/preview`).send({})
		const [mine, other] = await Promise.all([Promise.all([1, 2, 3, 4, 5].map(() => preview(a))), preview(b)])
		expect(mine.map((r) => r.status).sort()).toEqual([200, 200, 429, 429, 429])
		expect(other.status).toBe(200)
		await preview(a).expect(200) // el hueco se libera
	})

	it('variables que no caben en el búfer de la pantalla llegan en varios mensajes', async () => {
		const { agent, d, path, tok } = await setup()
		// 8000 B de texto que en JSON ocupan 48 KB; la plantilla las declara (2.4: un replace no lleva lo no declarado)
		const vars = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`v${i}`, '\u0001'.repeat(200)]))
		const declared = Object.fromEntries(Object.keys(vars).map((k) => [k, '']))
		await agent.put(`${path}/template`).send({ id: 'inicio', vars: declared, layers: [{ id: 'base', items: [] }] }).expect(200)
		const dev = await device(tok.token)
		await synced(dev, d.deviceId, { limits: { tpl: 16384, msg: 175000 } })
		const collect = async () => {
			const got = [await dev.take(), ...(await dev.drain())]
			for (const m of got) expect(Buffer.byteLength(JSON.stringify(m))).toBeLessThanOrEqual(16384)
			return got
		}
		const merged = (got: Msg[]) => Object.assign({}, ...got.map((m) => m.v))

		await agent.put(`${path}/vars`).send(vars).expect(200)
		const replaced = await collect()
		expect(replaced.map((m) => m.mode)).toEqual(['replace', ...replaced.slice(1).map(() => 'set')])
		expect(replaced.length).toBeGreaterThan(1)
		expect(merged(replaced)).toEqual(vars)

		await agent.post(`${path}/events`).send({ name: 'aviso', v: vars }).expect(202)
		const sent = await collect()
		expect(sent.at(-1)).toEqual({ type: 'event', name: 'aviso' })
		expect(merged(sent.slice(0, -1))).toEqual(vars)
		dev.ws.close()
	})

	it('una plantilla mayor que limits.tpl de la pantalla se rechaza con un error legible y no se le manda', async () => {
		const { agent, d, path, tok } = await setup()
		const items = Array.from({ length: 150 }, (_, i) => ({ type: 'text', x: 0, y: i, text: 'a'.repeat(70) }))
		const big = { id: 'grande', layers: [{ id: 'a', items }] }
		expect(JSON.stringify(big).length).toBeGreaterThan(16384)

		// guardada antes de saber qué pantalla es: al sincronizar no se manda y queda apuntado
		await agent.put(`${path}/template`).send(big).expect(200)
		const dev = await device(tok.token)
		dev.send(hello(d.deviceId, { limits: { tpl: 16384 } }))
		expect((await dev.take()).type).toBe('vars')
		await vi.waitFor(async () => {
			const { info } = (await agent.get(path).expect(200)).body
			expect(info.problems[0]).toMatchObject({ code: 'budget_exceeded', message: expect.stringContaining('16384') })
		})

		const r = await agent.put(`${path}/template`).send(big).expect(422)
		expect(r.body.issues[0]).toMatchObject({ code: 'budget_exceeded', message: expect.stringContaining('16384') })
		await dev.nothingMore()
		dev.ws.close()
	})

	it('un asset grande que tarda más de 10 s en guardarse no vence ni corta la conexión', async () => {
		const { agent, d, path, tok } = await setup()
		const photo = png(172, 320, () => [...randomBytes(3), 255])
		await upload(agent, path, 'foto', photo).expect(200)
		const items = [{ type: 'image', asset: 'foto', x: 0, y: 0 }]
		await agent
			.put(`${path}/template`)
			.send({ id: 't', layers: [{ id: 'a', items }] })
			.expect(200)
		// ocupada escribiendo flash: ni pong ni ack
		const dev = await device(tok.token, { autoPong: false })
		dev.send(hello(d.deviceId))
		ackTemplate(dev, await dev.take())
		const asset = await dev.take()
		expect(asset.type).toBe('asset')
		await sleep(21_000) // pasados dos latidos
		expect(dev.ws.readyState).toBe(WebSocket.OPEN)
		ackAsset(dev, asset)
		expect((await dev.take()).type).toBe('vars')
		expect((await agent.get(path).expect(200)).body.info.problems).toBeUndefined()
		dev.ws.close()
	}, 40_000)
})

describe('MDP2 2.1', () => {
	// usa listas y cycle (piden caps.ext) y lleva ui
	const extended: TemplateV2 = {
		id: 'ext',
		vars: { mesa: 0, sitio: '' },
		lists: { xs: [1, 2, 3] },
		layers: [
			{
				id: 'a',
				items: [
					{ type: 'rect', x: 0, y: 0, w: "=at('xs',0)", h: 10, fill: '#FF0000' },
					{
						type: 'rect',
						x: 0,
						y: 20,
						w: 10,
						h: 10,
						fill: "=mesa==7 && $id=='md-'+sitio && $uid>0 ? '#00FF00' : '#0000FF'",
					},
				],
			},
			{ id: 'b', items: [] },
		],
		rules: [{ on: 'btn0.short', do: [{ cycle: ['a', 'b'] }] }],
		ui: { title: 'Extendida', buttons: { 'btn0.short': 'Girar' } },
	}
	const plain: TemplateV2 = { id: 'simple', layers: [], ui: { title: 'Simple' } }

	it('ext: sin hello se acepta, a una 2.0 ni se le manda ni se deja activar, y ui nunca viaja', async () => {
		const { agent, d, path, tok } = await setup()
		await agent.put(`${path}/template`).send(extended).expect(200)

		const old = await device(tok.token)
		old.send(hello(d.deviceId))
		expect((await old.take()).type).toBe('vars')
		await old.nothingMore()
		await vi.waitFor(async () =>
			expect((await agent.get(path).expect(200)).body.info.problems[0].code).toBe('unsupported_by_device'),
		)
		for (const call of [
			agent.put(`${path}/template`).send(extended),
			agent.patch(path).send({ activeTemplateId: 'ext' }),
		])
			expect((await call.expect(422)).body.issues[0].code).toBe('unsupported_by_device')
		old.ws.close()

		const dev = await device(tok.token)
		dev.send(hello(d.deviceId, { ext: 1 }))
		const sent = await dev.take()
		expect(sent.template).toEqual(stripUi(extended))
		expect(sent.rev).toBe(templateRev(stripUi(extended)))
		ackTemplate(dev, sent)
		expect(await dev.take()).toMatchObject({ type: 'vars', mode: 'replace' })
		// guardada sigue con ui
		expect((await agent.get(path).expect(200)).body).toMatchObject({ rev: sent.rev, template: { ui: extended.ui } })
		dev.ws.close()
	})

	it('historial: listar, ver y reenviar plantillas guardadas', async () => {
		const { agent, d, path, tok } = await setup()
		await agent.put(`${path}/template`).send(plain).expect(200)
		const dev = await device(tok.token)
		expect((await synced(dev, d.deviceId)).template).toEqual({ id: 'simple', layers: [] })

		const list = (await agent.get(`${path}/templates`).expect(200)).body
		expect(list.map((t: Msg) => t.id)).toEqual(['inicio', 'simple'])
		expect((await agent.get(`${path}/templates/simple`).expect(200)).body).toEqual(plain)
		await agent.get(`${path}/templates/nada`).expect(404)
		await (await user()).agent.get(`${path}/templates/simple`).expect(404)

		await agent.patch(path).send({ activeTemplateId: 'inicio' }).expect(200)
		const back = await dev.take()
		expect(back).toMatchObject({ type: 'template', template: { id: 'inicio' } })
		ackTemplate(dev, back)
		expect((await dev.take()).type).toBe('vars')
		dev.ws.close()
	})

	it('listas y constantes: viajan mezcladas, ni el replace ni el borrado de vars las pisan', async () => {
		const { agent, d, path, tok } = await setup()
		await agent.put(`${path}/template`).send(extended).expect(200)
		const dev = await device(tok.token)
		await synced(dev, d.deviceId, { ext: 1 })

		const sitio = d.deviceId.slice(3).toLowerCase()
		const constants = { mesa: 7, sitio }
		expect((await agent.put(`${path}/constants`).send({ constants }).expect(200)).body).toEqual({ constants })
		expect((await agent.get(`${path}/constants`).expect(200)).body).toEqual({ constants })
		expect(await dev.take()).toEqual({ type: 'vars', mode: 'replace', v: constants })

		// lo que sobra de la lista se descarta y la constante manda sobre la variable del mismo nombre
		const xs = Array.from({ length: 300 }, () => 40)
		const set = await agent.put(`${path}/vars`).send({ xs, mesa: 1 }).expect(200)
		expect(set.body.vars).toEqual({ xs: xs.slice(0, 128), mesa: 1 })
		expect(await dev.take()).toEqual({ type: 'vars', mode: 'replace', v: { xs: xs.slice(0, 128), ...constants } })
		await agent.patch(`${path}/vars`).send({ mesa: null }).expect(200)
		expect(await dev.take()).toEqual({ type: 'vars', mode: 'set', v: { mesa: 7 } })
		await agent.put(`${path}/vars`).send({}).expect(200)
		expect(await dev.take()).toEqual({ type: 'vars', mode: 'replace', v: constants })
		await agent
			.post(`${path}/events`)
			.send({ name: 'x', v: { mesa: 2, xs: [5] } })
			.expect(202)
		expect(await dev.take()).toEqual({ type: 'event', name: 'x', v: { mesa: 7, xs: [5] } })

		for (const bad of [{ xs: 1 }, { otra: [1] }]) {
			const r = await agent.patch(`${path}/vars`).send(bad).expect(422)
			expect(r.body.issues[0].code).toBe('bad_value')
		}
		const many = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`c${i}`, i]))
		for (const bad of [many, { 'Mal-nombre': 1 }, { a: null }, { xs: [1] }, { a: 'x'.repeat(201) }, undefined])
			await agent.put(`${path}/constants`).send({ constants: bad }).expect(422)
		expect((await agent.get(path).expect(200)).body.constants).toEqual(constants)
		await (await user()).agent.get(`${path}/constants`).expect(404)

		// la vista previa lleva las constantes y el deviceId, como la placa
		const shot = await agent
			.post(`${path}/preview`)
			.send({ vars: { mesa: 0, xs: [50] } })
			.expect(200)
		const img = PNG.sync.read(shot.body as Buffer)
		const at = (x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4).subarray(0, 3)]
		expect([at(49, 0), at(50, 0), at(5, 25)]).toEqual([
			[255, 0, 0],
			[0, 0, 0],
			[0, 255, 0],
		])

		// la lista guardada no viaja ni estorba con una plantilla que no la declara
		await agent
			.put(`${path}/vars`)
			.send({ xs: [9] })
			.expect(200)
		await dev.take()
		await agent.put(`${path}/template`).send(plain).expect(200)
		const next = await dev.take()
		ackTemplate(dev, next)
		expect(await dev.take()).toEqual({ type: 'vars', mode: 'replace', v: constants })
		expect((await agent.patch(`${path}/vars`).send({ a: 1 }).expect(200)).body.vars).toEqual({ a: 1 })
		dev.ws.close()
	})

	it('estado en vivo: se pide sin inundar, se guarda el último y queda al desconectar', async () => {
		const { agent, d, path, tok } = await setup()
		expect((await agent.get(`${path}/state`).expect(200)).body).toEqual({ online: false, state: null, at: null, fresh: false })

		const old = await device(tok.token)
		await synced(old, d.deviceId)
		expect((await agent.get(`${path}/state`).expect(200)).body.online).toBe(true)
		await old.nothingMore() // una 2.0 no sabe contestar
		old.ws.close()

		const dev = await device(tok.token)
		await synced(dev, d.deviceId, { ext: 1 })
		for (let i = 0; i < 6; i++) await agent.get(`${path}/state`).expect(200)
		const asked = await dev.drain()
		expect(asked[0]).toEqual({ type: 'cmd', op: 'state' })
		expect(asked.length).toBeLessThanOrEqual(2)
		const state = {
			type: 'state',
			tpl: { id: 'inicio', rev: '0123456789abcdef' },
			vars: { mensaje: 'hola' },
			lists: {},
			z: {},
			rot: 0,
			brightness: 18,
			fps: 20,
			errors: 0,
			uptime: 5,
		}
		dev.send(state)
		await vi.waitFor(async () =>
			expect((await agent.get(`${path}/state`).expect(200)).body).toEqual({
				online: true,
				state,
				at: expect.any(String),
				fresh: false,
			}),
		)
		// `?wait=1` espera lo que conteste la placa a esta petición: así la web sabe que el dato llegó
		await new Promise((r) => setTimeout(r, 2100))
		await dev.drain()
		const waiting = agent
			.get(`${path}/state?wait=1`)
			.expect(200)
			.then((r) => r.body)
		expect(await dev.take()).toEqual({ type: 'cmd', op: 'state' })
		dev.send({ ...state, vars: { mensaje: 'nuevo' } })
		expect(await waiting).toMatchObject({ fresh: true, state: { vars: { mensaje: 'nuevo' } } })
		dev.ws.close()
		await vi.waitFor(async () =>
			expect((await agent.get(`${path}/state`).expect(200)).body).toMatchObject({ online: false, state: { vars: { mensaje: 'nuevo' } } }),
		)
		await request(s.url).get(`${path}/state`).expect(401)
		await request(s.url).get(`${path}/state`).set(bearer(tok.token)).expect(404)
	})
})
