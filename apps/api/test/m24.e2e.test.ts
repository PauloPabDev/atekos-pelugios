import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { CreatedApiToken, type Scope } from '@atekos/shared'
import {
	AlertAckMessage,
	PressCmd,
	ResetCmd,
	ServerMessage,
	StreamEvents,
	type StreamEvent,
	type TemplateV2,
} from '@atekos/shared/v2'
import { PNG } from 'pngjs'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { z } from 'zod'
import { startStack } from './stack'

// MetaDisplay 2.4 de extremo a extremo: enrolment, SSE, alertas, acciones HTTP, botones, poda y documentación.

// Acciones: los nombres `*.test` resuelven por esta tabla; `hook.test` llega a un servidor local (la guardia SSRF no
// dejaría conectar a 127.0.0.1). Mismo montaje que mdp2.e2e.test.ts.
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
			? plain({ ...opts, lookup: undefined, host: '127.0.0.1', port: net.port, path: url.pathname + url.search }, cb)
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
		.send({ email: `m24-${n}@x.com`, username: `m24u${n}`, password: 'clave-larga-123' })
		.expect(201)
	const cookie = (res.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ')
	return { agent, id: res.body.id as string, cookie }
}
const hw = () => `md-${randomBytes(6).toString('hex').toUpperCase()}`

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

const FromServer = z.union([ServerMessage, PressCmd, ResetCmd, AlertAckMessage])
async function device(tok: string, o: { autoPong?: boolean } = {}) {
	const ws = new WebSocket(`${s.url.replace('http', 'ws')}/ws/device`, { headers: bearer(tok), ...o })
	const inbox: Msg[] = []
	ws.on('message', (raw) => {
		const msg = JSON.parse(raw.toString()) as Msg
		FromServer.parse(msg)
		inbox.push(msg)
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
	return {
		ws,
		inbox,
		send: (m: unknown) => ws.send(JSON.stringify(m)),
		async take() {
			await vi.waitFor(() => expect(inbox.length).toBeGreaterThan(read), { timeout: 8000 })
			return inbox[read++]!
		},
		async drain() {
			await sleep(400)
			const rest = inbox.slice(read)
			read = inbox.length
			return rest
		},
		close: () =>
			Promise.race([
				closed.then((code) => ({ code, reason })),
				sleep(40_000).then(() => Promise.reject(new Error('el socket no se cerró'))),
			]),
	}
}
type Device = Awaited<ReturnType<typeof device>>

const hello = (deviceId: string, o: { ext?: number; fw?: string } = {}) => ({
	type: 'hello',
	protocol: 2,
	deviceId: deviceId.toLowerCase(),
	boot: 111,
	fw: o.fw ?? '2.4.0',
	display: { w: 172, h: 320, rot: 0, fps: 20, buttons: 1, touch: false },
	caps: {
		items: ['pixels', 'sprite', 'line', 'rect', 'circle', 'ellipse', 'arc', 'poly', 'path', 'text', 'image'],
		fonts: ['mono', 'sans', 'pixel'],
		fmts: ['idx', 'rgb'],
		ext: o.ext ?? 2,
	},
	limits: { tpl: 65536, msg: 1048576, assets: 1048576, vars: 128, nodes: 4096, keys: 512, brightness: 50 },
	have: { tpl: null, assets: {} },
})
const ackTemplate = (dev: Device, m: Msg) => dev.send({ type: 'ack', of: 'template', rev: m.rev, ok: true })

async function synced(dev: Device, deviceId: string, o: Parameters<typeof hello>[1] = {}) {
	dev.send(hello(deviceId, o))
	const tpl = await dev.take()
	expect(tpl.type).toBe('template')
	ackTemplate(dev, tpl)
	expect(await dev.take()).toMatchObject({ type: 'vars', mode: 'replace' })
	return tpl
}

// Un cliente SSE: acumula los eventos ya validados con los esquemas de m24.
function stream(cookie: string) {
	const events: StreamEvent[] = []
	const raw: string[] = []
	const req = http.get(`${s.url}/api/v1/stream`, { headers: { cookie } })
	let buf = ''
	const ready = once(req, 'response').then((args) => {
		const res = args[0] as http.IncomingMessage
		res.setEncoding('utf8')
		res.on('data', (chunk: string) => {
			buf += chunk
			const blocks = buf.split('\n\n')
			buf = blocks.pop()!
			for (const b of blocks) {
				raw.push(b)
				const type = /^event: (.+)$/m.exec(b)?.[1]
				const data = /^data: (.+)$/m.exec(b)?.[1]
				if (!type || type === 'ping' || !data) continue
				events.push({ type, data: StreamEvents[type as keyof typeof StreamEvents].parse(JSON.parse(data)) } as StreamEvent)
			}
		})
		return res
	})
	type Data<K extends StreamEvent['type']> = Extract<StreamEvent, { type: K }>['data']
	const find = <K extends StreamEvent['type']>(type: K, pred: (d: Data<K>) => boolean = () => true): Promise<Data<K>> =>
		vi.waitFor(
			() => {
				const e = events.find((x) => x.type === type && pred(x.data as Data<K>))
				expect(e, JSON.stringify(events)).toBeTruthy()
				return e!.data as unknown
			},
			{ timeout: 8000 },
		) as Promise<Data<K>>
	return { events, raw, ready, find, close: () => req.destroy() }
}

// Cada llamada con su IP (trust proxy 1): el límite de 10/min por IP no mezcla unas pruebas con otras
let ipn = 0
const enroll = (body: unknown, ip = `10.9.${++ipn >> 8}.${ipn & 255}`) =>
	request(s.url).post(api('/enroll')).set('x-forwarded-for', ip).send(body as object)
const enrollBody = (deviceId: string, secret = randomBytes(32).toString('hex')) => ({ deviceId, secret, fw: '2.4.0' })
const codeOf = (claimUrl: string) => claimUrl.split('/v/')[1]!

describe('MDP2 2.4 enrolment y vinculación', () => {
	it('la placa se registra, el dueño la vincula con un código de un solo uso y el poll entrega el token una vez', async () => {
		const u = await user()
		const deviceId = hw()
		const body = enrollBody(deviceId)
		await enroll({ deviceId: 'x', secret: 'y' }).expect(422)
		const first = (await enroll(body).expect(200)).body
		expect(first).toMatchObject({ state: 'pending', expiresInS: 1800, pollEveryMs: 3000 })
		expect(first.claimUrl).toMatch(/\/v\/[\w-]{22}$/)
		const code = codeOf(first.claimUrl)

		const info = await request(s.url).get(api(`/claims/${code}`)).expect(200) // sin sesión también
		expect(info.body).toMatchObject({ deviceId, shortId: deviceId.slice(-4), fw: '2.4.0', takeover: false })
		await request(s.url).post(api(`/claims/${code}`)).send({}).expect(401)
		await request(s.url).get(api('/enroll/poll')).set(bearer(first.pollToken)).expect(200, { state: 'pending' })

		// un enroll nuevo invalida el pendiente anterior
		const second = (await enroll(body).expect(200)).body
		await request(s.url).get(api(`/claims/${code}`)).expect(404)
		await request(s.url).get(api('/enroll/poll')).set(bearer(first.pollToken)).expect(410, { state: 'expired' })

		const claim = await u.agent.post(api(`/claims/${codeOf(second.claimUrl)}`)).send({}).expect(201)
		expect(claim.body.display).toMatchObject({ deviceId, name: `Pantalla ${deviceId.slice(-4)}`, protocol: 2, online: false })
		const err = await u.agent.post(api(`/claims/${codeOf(second.claimUrl)}`)).send({}).expect(409)
		expect(err.body.error).toBe('claim_used')

		const got = (await request(s.url).get(api('/enroll/poll')).set(bearer(second.pollToken)).expect(200)).body
		expect(got).toMatchObject({ state: 'claimed', name: claim.body.display.name })
		expect(got.token).toMatch(/^dmt_/)
		expect(got.server).toMatch(/^wss?:\/\/.*\/ws\/device$/)
		await request(s.url).get(api('/enroll/poll')).set(bearer(second.pollToken)).expect(410) // una sola vez
		const stored = await s.c.pool.query('select token_enc from device_enrollments where code_hash is not null')
		expect(stored.rows.every((r) => r.token_enc === null)).toBe(true)

		// el token es un display:connect normal
		const dev = await device(got.token)
		dev.send(hello(deviceId))
		expect((await dev.take()).type).toBe('template')
		dev.ws.close()
	})

	it('con su secreto vuelve a recibir un token y el anterior se revoca; con otro secreto es takeover solo del dueño', async () => {
		const a = await user()
		const b = await user()
		const deviceId = hw()
		const body = enrollBody(deviceId)
		const p = (await enroll(body).expect(200)).body
		await a.agent.post(api(`/claims/${codeOf(p.claimUrl)}`)).send({ name: 'Cocina' }).expect(201)
		const t1 = (await request(s.url).get(api('/enroll/poll')).set(bearer(p.pollToken)).expect(200)).body.token

		const again = (await enroll(body).expect(200)).body
		expect(again).toMatchObject({ state: 'claimed', name: 'Cocina' })
		expect(again.token).not.toBe(t1)
		const old = new WebSocket(`${s.url.replace('http', 'ws')}/ws/device`, { headers: bearer(t1) })
		await expect(once(old, 'open')).rejects.toThrow() // 401: revocado
		const dev = await device(again.token)
		dev.ws.close()

		// formateo duro sin red: otro secreto
		const other = enrollBody(deviceId)
		const tk = (await enroll(other).expect(200)).body
		expect(tk).toMatchObject({ state: 'pending', takeover: true })
		await expect(b.agent.get(api(`/claims/${codeOf(tk.claimUrl)}`)).expect(200)).resolves.toMatchObject({
			body: { takeover: true },
		})
		const denied = await b.agent.post(api(`/claims/${codeOf(tk.claimUrl)}`)).send({}).expect(409)
		expect(denied.body.error).toBe('owned_by_other')
		const info = await a.agent.get(api(`/claims/${codeOf(tk.claimUrl)}`)).expect(200)
		expect(info.body.displayName).toBe('Cocina') // solo el dueño lo ve
		await a.agent.post(api(`/claims/${codeOf(tk.claimUrl)}`)).send({}).expect(201)
		const t2 = (await request(s.url).get(api('/enroll/poll')).set(bearer(tk.pollToken)).expect(200)).body.token
		expect(t2).toMatch(/^dmt_/)
		// el secreto viejo ya no es la identidad
		const stale = (await enroll(body).expect(200)).body
		expect(stale.state).toBe('pending')
	})

	it('adopta la pantalla creada a mano (conserva plantilla y datos); otra cuenta no puede', async () => {
		const a = await setup('Mía')
		const other = await user()
		await a.agent.patch(`${a.path}/vars`).send({ mensaje: 'hola' }).expect(200)
		const p = (await enroll(enrollBody(a.d.deviceId)).expect(200)).body
		expect(p.takeover).toBeUndefined()
		await other.agent.post(api(`/claims/${codeOf(p.claimUrl)}`)).send({}).expect(409)
		// el intento ajeno no gastó el código: el dueño lo usa y la pantalla conserva su plantilla y sus datos
		const claim = await a.agent.post(api(`/claims/${codeOf(p.claimUrl)}`)).send({}).expect(201)
		expect(claim.body.display).toMatchObject({ id: a.d.id, name: 'Mía' })
		expect((await a.agent.get(a.path)).body.vars).toEqual({ mensaje: 'hola' })
		const row = await s.c.pool.query('select secret_hash from displays where id = $1', [a.d.id])
		expect(row.rows[0].secret_hash).toMatch(/^[0-9a-f]{64}$/)
		const poll = await request(s.url).get(api('/enroll/poll')).set(bearer(p.pollToken)).expect(200)
		expect(poll.body.token).toMatch(/^dmt_/)
	})

	it('desvincular: DELETE y release cierran el socket con 1008 unlinked y borran el secreto', async () => {
		const u = await user()
		const deviceId = hw()
		const p = (await enroll(enrollBody(deviceId)).expect(200)).body
		const claim = await u.agent.post(api(`/claims/${codeOf(p.claimUrl)}`)).send({}).expect(201)
		const tok = (await request(s.url).get(api('/enroll/poll')).set(bearer(p.pollToken)).expect(200)).body.token
		const dev = await device(tok)
		await synced(dev, deviceId)
		await u.agent.delete(api(`/displays/${deviceId}`)).expect(204)
		expect(await dev.close()).toEqual({ code: 1008, reason: 'unlinked' })
		const row = await s.c.pool.query('select 1 from displays where id = $1', [claim.body.display.id])
		expect(row.rowCount).toBe(0)

		// release con el token de la placa
		const p2 = (await enroll(enrollBody(deviceId)).expect(200)).body
		await u.agent.post(api(`/claims/${codeOf(p2.claimUrl)}`)).send({}).expect(201)
		const tok2 = (await request(s.url).get(api('/enroll/poll')).set(bearer(p2.pollToken)).expect(200)).body.token
		const dev2 = await device(tok2)
		await synced(dev2, deviceId)
		await request(s.url).post(api('/enroll/release')).expect(401)
		await request(s.url).post(api('/enroll/release')).set(bearer(tok2)).expect(204)
		expect(await dev2.close()).toEqual({ code: 1008, reason: 'unlinked' })
		await u.agent.get(api(`/displays/${deviceId}`)).expect(404)
	})

	it('límite de 6 registros por minuto y por deviceId', async () => {
		const deviceId = hw()
		const codes: number[] = []
		for (let i = 0; i < 7; i++)
			codes.push((await enroll(enrollBody(deviceId))).status)
		expect(codes).toEqual([200, 200, 200, 200, 200, 200, 429])
	})
})

describe('MDP2 2.4 tiempo real (SSE)', () => {
	it('snapshot, presencia, info, plantilla, vars, eventos y alertas; otro usuario no ve nada', async () => {
		const { agent, cookie, d, path, tok } = await setup()
		const stranger = await user()
		const mine = stream(cookie)
		const theirs = stream(stranger.cookie)
		const res = await mine.ready
		expect(res.headers['content-type']).toContain('text/event-stream')
		expect(res.headers['cache-control']).toBe('no-store')
		const snap = await mine.find('snapshot')
		expect(snap.displays).toEqual([expect.objectContaining({ id: d.id, hardwareId: d.deviceId, online: false })])

		const dev = await device(tok.token)
		await synced(dev, d.deviceId)
		const on = await mine.find('presence', (p) => p.online)
		expect(on.displayId).toBe(d.id)
		expect(on.connectedSince).toBeTruthy()
		await mine.find('info', (i) => i.displayId === d.id && i.fw === '2.4.0')

		await agent.patch(`${path}/vars`).send({ mensaje: 'hola' }).expect(200)
		await mine.find('vars', (v) => v.keys?.[0] === 'mensaje')
		await agent
			.put(`${path}/template`)
			.send({ id: 'otra', vars: { x: 1 }, layers: [{ id: 'a', items: [] }] })
			.expect(200)
		await mine.find('template', (t) => t.templateId === 'otra')
		const tpl = await dev.take()
		ackTemplate(dev, tpl)
		await dev.drain()

		dev.send({ type: 'event', id: 1, name: 'boton', data: { n: 1 }, uptime: 1 })
		await mine.find('event', (e) => e.name === 'boton' && e.data.n === 1)
		dev.send({ type: 'alert', id: 2, code: 'low_signal', level: 'warn', msg: 'WiFi débil (-84 dBm)', data: { rssi: -84 } })
		await mine.find('alert', (a) => a.code === 'low_signal' && a.level === 'warn' && a.data?.rssi === -84)

		dev.ws.close()
		const off = await mine.find('presence', (p) => !p.online)
		expect(off.reason).toBe('closed')

		await agent.delete(path).expect(204)
		await mine.find('deleted', (x) => x.displayId === d.id)
		expect(theirs.events.map((e) => e.type)).toEqual(['snapshot'])
		expect(mine.raw.join('')).not.toContain('Bearer')
		mine.close()
		theirs.close()
	})

	it('una placa que no contesta al ping se da por caída (≤ 25 s) con reason timeout; el REST coincide', async () => {
		const { agent, cookie, d, path, tok } = await setup()
		const mine = stream(cookie)
		await mine.ready
		const dev = await device(tok.token, { autoPong: false })
		await synced(dev, d.deviceId)
		await mine.find('presence', (p) => p.online)
		expect((await agent.get(path)).body.online).toBe(true)
		const started = Date.now()
		const off = await vi.waitFor(async () => mine.find('presence', (p) => !p.online), { timeout: 35_000, interval: 500 })
		expect(off.reason).toBe('timeout')
		expect(Date.now() - started).toBeLessThan(30_000)
		expect((await agent.get(path)).body.online).toBe(false)
		mine.close()
	}, 60_000)

	it('una conexión que reemplaza a otra no deja la pantalla fuera de línea', async () => {
		const { agent, d, path, tok } = await setup()
		const a = await device(tok.token)
		await synced(a, d.deviceId)
		const b = await device(tok.token)
		await synced(b, d.deviceId)
		expect((await a.close()).code).toBe(1008)
		await sleep(300)
		expect((await agent.get(path)).body.online).toBe(true)
		b.ws.close()
	})
})

describe('MDP2 2.4 alertas e historial', () => {
	it('se guardan, se confirman con ack, no se repiten y salen en ?kind=', async () => {
		const { agent, d, path, tok } = await setup()
		const dev = await device(tok.token)
		await synced(dev, d.deviceId)
		const alert = { type: 'alert', id: 1, code: 'low_memory', level: 'error', msg: 'Poca memoria', data: { heap: 20000 } }
		dev.send(alert)
		expect(await dev.take()).toEqual({ type: 'ack', of: 'alert', id: 1 })
		dev.send(alert) // reintento: se reconfirma sin reprocesar
		expect(await dev.take()).toEqual({ type: 'ack', of: 'alert', id: 1 })
		dev.send({ type: 'event', id: 2, name: 'boton', data: {}, uptime: 1 })
		expect(await dev.take()).toEqual({ type: 'ack', of: 'event', id: 2 })
		dev.send({ ...alert, id: 3, code: 'BAD CODE' }) // mal formada: se ignora
		await dev.drain()

		const alerts = (await agent.get(`${path}/events?kind=alert&limit=1`).expect(200)).body
		expect(alerts).toEqual([
			expect.objectContaining({ kind: 'alert', code: 'low_memory', level: 'error', msg: 'Poca memoria', data: { heap: 20000 } }),
		])
		expect((await agent.get(`${path}/events`).expect(200)).body.map((e: Msg) => e.name)).toEqual(['boton'])
		const all = (await agent.get(`${path}/events?kind=all`).expect(200)).body
		expect(all.map((e: Msg) => e.kind)).toEqual(['event', 'alert'])
		await agent.get(`${path}/events?kind=otra`).expect(400)
		dev.ws.close()
	})
})

type Hit = { method: string; url: string; headers: http.IncomingHttpHeaders; body: string }
const hits: Hit[] = []
const hitsOn = (path: string) => hits.filter((h) => h.url.split('?')[0] === path)

describe('MDP2 2.4 acciones HTTP', () => {
	const receiver = http.createServer((req, res) => {
		let body = ''
		req.on('data', (c) => (body += c))
		req.on('end', () => {
			hits.push({ method: req.method!, url: req.url!, headers: req.headers, body })
			if (req.url!.startsWith('/vars')) return res.writeHead(200).end(JSON.stringify({ vars: { mensaje: 'desde la acción' } }))
			if (req.url!.startsWith('/falla')) return res.writeHead(503).end()
			res.writeHead(200).end('ok')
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

	it('auth bearer con secreto que no se devuelve, huecos {{data.x}}, alerta:*, entregas y SSE delivery', async () => {
		const { agent, cookie, d, path, tok } = await setup()
		const mine = stream(cookie)
		await mine.ready
		const dev = await device(tok.token)
		await synced(dev, d.deviceId)
		const rule = {
			on: 'alert:*',
			name: 'Avisar',
			method: 'POST',
			url: url('/aviso/{{data.code}}'),
			query: { n: '{{data.rssi}}' },
			headers: { 'X-Display': '{{display}}' },
			body: { type: 'json', content: { texto: '{{data.msg}}', quien: '{{name}}' } },
			auth: { type: 'bearer', secret: 'TOKEN-SECRETO' },
			sign: true,
		}
		const put = (await agent.put(`${path}/actions`).send([rule]).expect(200)).body
		expect(put[0].signSecret).toMatch(/^whsec_/)
		expect(JSON.stringify(put)).not.toContain('TOKEN-SECRETO')
		expect(put[0].auth).toEqual({ type: 'bearer', hasSecret: true })
		const id = put[0].id as string
		const stored = await s.c.pool.query('select auth_secret_enc from display_actions where display_id = $1', [d.id])
		expect(stored.rows[0].auth_secret_enc).not.toContain('TOKEN-SECRETO')

		// sin secret se conserva el anterior; la firma ya no se enseña
		const kept = (await agent.put(`${path}/actions`).send([{ ...rule, id, auth: { type: 'bearer' }, name: 'Avisar 2' }]).expect(200)).body
		expect(kept[0]).toMatchObject({ id, name: 'Avisar 2', auth: { type: 'bearer', hasSecret: true } })
		expect(kept[0].signSecret).toBeUndefined()
		expect((await agent.get(`${path}/actions`).expect(200)).body).toEqual(kept)

		dev.send({ type: 'alert', id: 1, code: 'low_signal', level: 'warn', msg: 'WiFi débil', data: { rssi: -84 } })
		expect(await dev.take()).toEqual({ type: 'ack', of: 'alert', id: 1 })
		await vi.waitFor(() => expect(hitsOn('/aviso/low_signal')).toHaveLength(1))
		const h = hitsOn('/aviso/low_signal')[0]!
		expect(h.method).toBe('POST')
		expect(h.url).toContain('n=-84')
		expect(h.headers.authorization).toBe('Bearer TOKEN-SECRETO')
		expect(h.headers['x-display']).toBe(d.deviceId)
		expect(h.headers['x-md-signature']).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/)
		expect(JSON.parse(h.body)).toEqual({ texto: 'WiFi débil', quien: 'alert:low_signal' })

		const delivery = await mine.find('delivery', (x) => x.actionId === id)
		expect(delivery).toMatchObject({ ok: true, status: 200, displayId: d.id })
		const list = (await agent.get(`${path}/actions/deliveries`).expect(200)).body
		expect(list[0]).toMatchObject({ actionId: id, event: 'alert:low_signal', ok: true, status: 200 })

		// «Probar»: manda un evento de muestra y devuelve el resultado
		const tested = (await agent.post(`${path}/actions/${id}/test`).send({ data: { code: 'prueba', msg: 'hola' } }).expect(200)).body
		expect(tested).toMatchObject({ ok: true, test: true, actionId: id })
		expect(hitsOn('/aviso/prueba')).toHaveLength(1)
		await agent.post(`${path}/actions/no-existe/test`).send({}).expect(404)
		mine.close()
		dev.ws.close()
	})

	it('GET con cabecera por token, applyResponseVars, errores legibles en el registro y circuito', async () => {
		const { agent, d, path, tok } = await setup()
		const dev = await device(tok.token)
		await synced(dev, d.deviceId)
		await agent
			.put(`${path}/actions`)
			.send([
				{
					on: 'ping',
					name: 'Vars',
					method: 'GET',
					url: url('/vars'),
					auth: { type: 'header', name: 'X-Api-Key', secret: 'k1' },
					applyResponseVars: true,
				},
				{ on: 'caida', name: 'Falla', method: 'DELETE', url: url('/falla') },
			])
			.expect(200)
		dev.send({ type: 'event', id: 1, name: 'ping', data: {}, uptime: 1 })
		expect(await dev.take()).toMatchObject({ type: 'ack', id: 1 })
		expect(await dev.take()).toEqual({ type: 'vars', mode: 'set', v: { mensaje: 'desde la acción' } })
		expect(hitsOn('/vars')[0]).toMatchObject({ method: 'GET', body: '' })
		expect(hitsOn('/vars')[0]!.headers['x-api-key']).toBe('k1')

		for (let id = 2; id <= 8; id++) {
			dev.send({ type: 'event', id, name: 'caida', data: {}, uptime: 1 })
			await dev.take()
			await sleep(100)
		}
		expect(hitsOn('/falla')).toHaveLength(5) // circuito abierto tras 5
		const list = (await agent.get(`${path}/actions/deliveries`).expect(200)).body as Msg[]
		expect(list.length).toBeLessThanOrEqual(20)
		expect(list.find((x) => !x.ok)).toMatchObject({ status: 503, error: 'El servidor respondió 503' })
		dev.ws.close()
	})

	it('valida: SSRF, huecos, cabeceras prohibidas, secreto obligatorio, ≤10; /hooks sigue de alias', async () => {
		const { agent, path } = await setup()
		const ok = { on: 'a', name: 'x', url: url('/ok') }
		const bad = async (rule: object, field: string) => {
			const r = await agent.put(`${path}/actions`).send([rule])
			expect(r.status, JSON.stringify(rule)).toBe(422)
			expect(JSON.stringify(r.body.issues), JSON.stringify(rule)).toContain(field)
		}
		await bad({ ...ok, url: 'https://127.0.0.1/' }, '/0/url')
		await bad({ ...ok, url: 'http://hook.test/' }, '/0/url')
		await bad({ ...ok, url: 'https://{{data.host}}/x' }, '/0/url')
		await bad({ ...ok, url: url('/{{data.a.b}}') }, 'Hueco')
		await bad({ ...ok, headers: { Authorization: 'x' } }, '/0/headers/Authorization')
		await bad({ ...ok, headers: { Cookie: 'x' } }, '/0/headers/Cookie')
		await bad({ ...ok, auth: { type: 'bearer' } }, '/0/auth/secret')
		await bad({ ...ok, method: 'GET', body: { type: 'json', content: '{}' } }, '/0/body')
		await agent.put(`${path}/actions`).send(Array.from({ length: 11 }, () => ok)).expect(422)
		await agent.get(`${path}/actions`).expect(200, [])

		// los webhooks son acciones: /hooks las ve y no pisa las demás
		await agent.put(`${path}/actions`).send([{ ...ok, method: 'PUT' }]).expect(200)
		const hooks = [{ event: 'boton', url: url('/ok') }]
		const put = (await agent.put(`${path}/hooks`).send(hooks).expect(200)).body
		expect(put[0].secret).toMatch(/^whsec_/)
		await agent.get(`${path}/hooks`).expect(200, hooks)
		const all = (await agent.get(`${path}/actions`).expect(200)).body
		expect(all.map((a: Msg) => a.method)).toEqual(['PUT', 'POST'])
		expect(all[1]).toMatchObject({ on: 'boton', sign: true, applyResponseVars: true })
	})
})

describe('MDP2 2.4 botones y reset', () => {
	it('press y reset llegan a la placa 2.4; sin conexión 409 offline; ext < 2 → 422; límite 10/s', async () => {
		const { agent, d, path, tok } = await setup()
		await agent.post(`${path}/buttons`).send({ press: 'short' }).expect(409).then((r) => expect(r.body.error).toBe('offline'))
		const dev = await device(tok.token)
		await synced(dev, d.deviceId)
		await agent.post(`${path}/buttons`).send({ press: 'short' }).expect(202)
		expect(await dev.take()).toEqual({ type: 'cmd', op: 'press', btn: 0, kind: 'short' })
		await agent.post(`${path}/buttons`).send({ button: 2, press: 'long' }).expect(202)
		expect(await dev.take()).toEqual({ type: 'cmd', op: 'press', btn: 2, kind: 'long' })
		await agent.post(`${path}/buttons`).send({ press: 'medio' }).expect(422)
		await agent.post(`${path}/reset`).send({ mode: 'soft' }).expect(202)
		expect(await dev.take()).toEqual({ type: 'cmd', op: 'reset', mode: 'soft' })
		await agent.post(`${path}/reset`).send({ mode: 'raro' }).expect(422)
		await dev.drain()
		const codes = (await Promise.all(Array.from({ length: 14 }, () => agent.post(`${path}/buttons`).send({ press: 'short' })))).map((r) => r.status)
		expect(codes.filter((c) => c === 429).length).toBeGreaterThanOrEqual(3) // ≤10 por segundo
		dev.ws.close()

		const old = await setup()
		const odev = await device(old.tok.token)
		await synced(odev, old.d.deviceId, { ext: 1, fw: '2.3.2' })
		const r = await old.agent.post(`${old.path}/buttons`).send({ press: 'short' }).expect(422)
		expect(r.body.error).toBe('unsupported_by_device')
		await old.agent.post(`${old.path}/reset`).send({ mode: 'soft' }).expect(422)
		odev.ws.close()
	})

	it('una plantilla con alert o brillo se rechaza si el último hello no trae ext ≥ 2', async () => {
		const { agent, d, path, tok } = await setup()
		const dev = await device(tok.token)
		await synced(dev, d.deviceId, { ext: 1, fw: '2.3.2' })
		const t = (extra: object) => ({
			id: 'con24',
			layers: [{ id: 'a', items: [] }],
			rules: [{ on: 'start', do: [{ alert: 'hola', msg: 'x' }] }],
			...extra,
		})
		for (const body of [t({}), { id: 'b', screen: { brightness: 20 }, layers: [{ id: 'a', items: [] }] }]) {
			const r = await agent.put(`${path}/template`).send(body)
			expect(r.status, JSON.stringify(r.body)).toBe(422)
			expect(JSON.stringify(r.body.issues)).toContain('unsupported_by_device')
		}
		dev.ws.close()
		const dev2 = await device(tok.token)
		await synced(dev2, d.deviceId, { ext: 2 })
		await agent.put(`${path}/template`).send(t({})).expect(200)
		dev2.ws.close()
	})
})

const png = (w: number, h: number) => {
	const img = new PNG({ width: w, height: h })
	for (let i = 0; i < w * h; i++) img.data.set([255, 0, 0, 255], i * 4)
	return PNG.sync.write(img)
}

describe('MDP2 2.4 cambio de plantilla, assets y documentación', () => {
	it('PUT template poda las variables que ya no declara y las manda en el replace; assets con usedByActive', async () => {
		const { agent, id, d, path, tok } = await setup()
		await agent.put(`${path}/assets/rojo`).set('content-type', 'image/png').send(png(8, 8)).expect(200)
		await agent.put(`${path}/assets/sobra`).set('content-type', 'image/png').send(png(4, 4)).expect(200)
		const a: TemplateV2 = {
			id: 'a',
			vars: { x: 0, y: 0 },
			layers: [{ id: 'l', items: [{ type: 'image', asset: 'rojo', x: 0, y: 0 }] }],
		}
		const put = (await agent.put(`${path}/template`).send(a).expect(200)).body
		expect(put.prunedVars).toEqual([])
		await agent.patch(`${path}/vars`).send({ x: 1, y: 2 }).expect(200)
		const assets = (await agent.get(`${path}/assets`).expect(200)).body
		expect(Object.fromEntries(assets.map((x: Msg) => [x.id, x.usedByActive]))).toEqual({ rojo: true, sobra: false })

		const dev = await device(tok.token)
		dev.send(hello(d.deviceId))
		ackTemplate(dev, await dev.take())
		const asset = await dev.take() // la placa guarda la imagen que la plantilla usa
		expect(asset).toMatchObject({ type: 'asset', id: 'rojo' })
		dev.send({ type: 'ack', of: 'asset', id: 'rojo', ok: true })
		expect(await dev.take()).toEqual({ type: 'vars', mode: 'replace', v: { x: 1, y: 2 } })
		const next = (await agent.put(`${path}/template`).send({ id: 'a', vars: { x: 0 }, layers: a.layers }).expect(200)).body
		expect(next.prunedVars).toEqual(['y'])
		expect(next.vars).toEqual({ x: 1 })
		ackTemplate(dev, await dev.take())
		const rest = await dev.drain()
		expect(rest.filter((m) => m.type === 'vars').at(-1)).toEqual({ type: 'vars', mode: 'replace', v: { x: 1 } })

		// PATCH /displays/:id (activar otra plantilla guardada) también devuelve lo podado
		await agent.put(`${path}/template`).send({ id: 'c', vars: { x: 0, y: 0 }, layers: [{ id: 'l', items: [] }] }).expect(200)
		await agent.patch(`${path}/vars`).send({ x: 5, y: 6 }).expect(200)
		const act = await agent.patch(path).send({ activeTemplateId: 'a' }).expect(200)
		expect(act.body).toMatchObject({ activeTemplateId: 'a', prunedVars: ['y'] })
		expect((await agent.get(path)).body.vars).toEqual({ x: 5 })

		// otra plantilla: lo no declarado desaparece
		const third = (await agent.put(`${path}/template`).send({ id: 'b', vars: {}, layers: [{ id: 'l', items: [] }] }).expect(200)).body
		expect(third.prunedVars).toEqual(['x'])
		expect((await agent.get(path)).body.vars).toEqual({})
		// editar la activa también poda (edit_template del MCP)
		await agent.patch(`${path}/vars`).send({ z: 1 }).expect(200)
		const edited = await s.c.displays.v2.editTemplate.execute({ kind: 'user', userId: id }, d.deviceId, [
			{ op: 'add', path: '/vars/w', value: 0 },
		])
		expect(edited.prunedVars).toEqual(['z'])
		expect((await agent.get(path)).body.vars).toEqual({})

		// Limpiar sin usar: las de ninguna plantilla
		await agent.delete(`${path}/assets`).expect(400)
		const clean = (await agent.delete(`${path}/assets?unused=true`).expect(200)).body
		expect(clean.deleted).toEqual(['sobra'])
		expect((await agent.get(`${path}/assets`)).body.map((x: Msg) => x.id)).toEqual(['rojo']) // la usa la plantilla guardada «a»
		dev.ws.close()
	})

	it('instrucciones largas por plantilla, resumen derivado y get_display.docs; nunca van a la placa', async () => {
		const { agent, d, path, tok } = await setup()
		const t = {
			id: 'ventas',
			vars: { total: 5 },
			layers: [{ id: 'l', items: [{ type: 'text', x: 0, y: 0, text: '{total}' }] }],
			rules: [{ on: 'event', name: 'sumar', do: [{ set: { total: '=total+1' } }] }],
			ui: { title: 'Ventas', desc: 'Cuenta ventas', inputs: { total: { type: 'number', label: 'Total', desc: 'Ventas de hoy' } } },
		}
		await agent.put(`${path}/template`).send(t).expect(200)
		expect((await agent.get(`${path}/templates/ventas/docs`).expect(200)).body).toEqual({ templateId: 'ventas', instructions: '', updatedAt: null })
		expect((await agent.get(path)).body.docs).toEqual({ short: 'Cuenta ventas', hasInstructions: false })
		const put = (await agent.put(`${path}/templates/ventas/docs`).send({ instructions: '# Ventas\nManda `set_vars`.' }).expect(200)).body
		expect(put).toMatchObject({ templateId: 'ventas', instructions: '# Ventas\nManda `set_vars`.' })
		await agent.put(`${path}/templates/ventas/docs`).send({ instructions: 'x'.repeat(16 * 1024 + 1) }).expect(422)
		await agent.put(`${path}/templates/nada/docs`).send({ instructions: 'x' }).expect(404)
		expect((await agent.get(path)).body.docs).toEqual({ short: 'Cuenta ventas', hasInstructions: true })

		const docs = (await agent.get(`${path}/docs`).expect(200)).body
		expect(docs).toMatchObject({
			templateId: 'ventas',
			title: 'Ventas',
			short: 'Cuenta ventas',
			instructions: '# Ventas\nManda `set_vars`.',
			vars: [expect.objectContaining({ name: 'total', type: 'number', initial: 5, desc: 'Ventas de hoy', example: 6 })],
			listens: [{ event: 'sumar' }],
		})
		// la placa no recibe `ui` ni las instrucciones
		const dev = await device(tok.token)
		dev.send(hello(d.deviceId))
		const tpl = await dev.take()
		expect(JSON.stringify(tpl)).not.toContain('Cuenta ventas')
		expect(JSON.stringify(tpl)).not.toContain('Manda')
		dev.ws.close()
		await request(s.url).get(`${path}/docs`).expect(401)
		await (await user()).agent.get(`${path}/docs`).expect(404)
	})
})
