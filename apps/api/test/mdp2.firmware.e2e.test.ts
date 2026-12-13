import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { CreatedApiToken } from '@atekos/shared'
import type { TemplateV2 } from '@atekos/shared/v2'
import { PNG } from 'pngjs'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { startStack } from './stack'

// MDP2 de extremo a extremo con el firmware de verdad: API real ↔ mdp2dev (mismo protocolo y motor que el chip,
// por stdin/stdout). Este fichero es el puente WebSocket. Compilar: MetaDisplay-C6/firmware-v2/test/host/run.sh
const BIN =
	process.env.MDP2DEV ??
	fileURLToPath(new URL('../../../../MetaDisplay-C6/firmware-v2/test/host/build/mdp2dev', import.meta.url))

type Msg = { type: string } & Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

// Un arranque de la pantalla: un proceso sobre una «flash» (carpeta) que sobrevive a los reinicios.
function screen(flash: string, deviceId: string) {
	const child = spawn(BIN, ['--fs', flash, '--id', deviceId], { stdio: ['pipe', 'pipe', 'pipe'] })
	const sent: Msg[] = [] // pantalla → servidor
	const received: Msg[] = [] // servidor → pantalla
	const logs: string[] = []
	const waiting: ((answer: string) => void)[] = []
	let ws: WebSocket | undefined
	createInterface({ input: child.stdout }).on('line', (line) => {
		if (line.startsWith('!ok')) return waiting.shift()?.(line.slice(4))
		if (!line.startsWith('{')) return logs.push(line)
		sent.push(JSON.parse(line) as Msg)
		if (ws?.readyState === WebSocket.OPEN) ws.send(line)
	})
	child.stderr.on('data', (d) => logs.push(String(d)))
	const cmd = (c: string) =>
		new Promise<string>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error(`mdp2dev no contesta a ${c}: ${logs.join('\n')}`)), 10_000)
			waiting.push((answer) => {
				clearTimeout(timer)
				resolve(answer)
			})
			child.stdin.write(`${c}\n`)
		})
	return {
		sent,
		received,
		logs,
		cmd,
		async connect(url: string, token: string) {
			const socket = new WebSocket(`${url.replace('http', 'ws')}/ws/device`, {
				headers: { authorization: `Bearer ${token}` },
			})
			ws = socket
			socket.on('message', (raw) => {
				const line = raw.toString()
				received.push(JSON.parse(line) as Msg)
				child.stdin.write(`${line}\n`)
			})
			const closed = new Promise<{ code: number; reason: string }>((resolve) =>
				socket.once('close', (code, why) => {
					void cmd('!disconnect').catch(() => {})
					resolve({ code, reason: why.toString() })
				}),
			)
			await once(socket, 'open', { signal: AbortSignal.timeout(5000) })
			await cmd('!connect')
			return closed
		},
		// lo que la pantalla dice de sí misma: tpl=… rev=… assets=N errors=N pending=N brightness=N
		async state() {
			return Object.fromEntries((await cmd('!state')).split(' ').map((kv) => kv.split('=') as [string, string]))
		},
		async off() {
			ws?.close()
			child.stdin.end()
			if (child.exitCode === null) await once(child, 'exit')
			expect(child.exitCode).toBe(0)
		},
	}
}
type Screen = ReturnType<typeof screen>

const png = (w: number, h: number, color: (x: number, y: number) => number[]) => {
	const img = new PNG({ width: w, height: h })
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) img.data.set(color(x, y), (y * w + x) * 4)
	return PNG.sync.write(img)
}

// Sin dependencias del tiempo, para que el renderizador de referencia y la pantalla puedan compararse píxel a píxel.
const scene: TemplateV2 = {
	id: 'escena',
	screen: { bg: '#102030' },
	vars: { ventas: 0, avisos: 0, marca: 'x' },
	persist: ['marca'],
	layers: [
		{
			id: 'base',
			items: [
				{ type: 'image', asset: 'foto', x: 6, y: 100 },
				{ type: 'image', asset: 'icono', x: 4, y: 4, scale: 3 },
				{ type: 'rect', x: 4, y: 290, w: '=ventas*4', h: 12, fill: '#66F3BF' },
				{ type: 'text', x: 4, y: 250, text: 'Ventas: {ventas} · {avisos}', font: 'sans', size: 20 },
			],
		},
	],
	rules: [
		{ on: 'btn0.short', do: [{ send: 'boton', data: { ventas: '=ventas', nota: 'a "b"' } }] },
		{ on: 'event', name: 'aviso', do: [{ inc: 'avisos' }] },
	],
}

describe.skipIf(!existsSync(BIN))('MDP2 con el firmware (mdp2dev)', () => {
	let s: Awaited<ReturnType<typeof startStack>>
	let flash: string
	let dev: Screen | undefined
	beforeAll(async () => {
		s = await startStack()
		flash = await mkdtemp(join(tmpdir(), 'mdp2dev-'))
	}, 180_000)
	afterAll(async () => {
		await dev?.off().catch(() => {})
		await s?.stop()
		if (flash) await rm(flash, { recursive: true, force: true })
	})

	const eventually = <T>(check: () => Promise<T>) => vi.waitFor(check, { timeout: 10_000, interval: 50 })

	it('alta, sync con frag, vars, vista, eventos, reinicio con `have` y revocación', async () => {
		const agent = request.agent(s.url)
		await agent
			.post('/api/v1/auth/register')
			.send({ email: 'fw@x.com', username: 'fwfw', password: 'clave-larga-123' })
			.expect(201)
		const hardwareId = 'md-c6c6c6c6c6c6'
		const d = (await agent.post('/api/v1/displays').send({ deviceId: hardwareId, name: 'Mesa' }).expect(201)).body
		const path = `/api/v1/displays/${d.deviceId}`
		const token = CreatedApiToken.parse(
			(
				await agent
					.post('/api/v1/tokens')
					.send({ name: 'pantalla', scopes: ['display:connect'], displayId: d.id })
					.expect(201)
			).body,
		)
		const detail = async () => (await agent.get(path).expect(200)).body

		// --- alta: la plantilla inicial del servidor
		dev = screen(flash, hardwareId)
		void dev.connect(s.url, token.token)
		await eventually(async () => expect((await dev!.state()).tpl).toBe('inicio'))
		await eventually(async () =>
			expect(await detail()).toMatchObject({
				online: true,
				info: {
					fw: expect.stringMatching(/^2\./),
					limits: { tpl: 40960 },
					mem: { heap: expect.any(Number), fs: expect.any(Number), arena: 40960, state: 8192 },
				},
			}),
		)
		expect(dev.sent[0]).toMatchObject({ type: 'hello', have: { tpl: null, assets: {} } })

		// --- sync en caliente: un asset pequeño y otro que viaja en frag y no cabe en RAM
		const upload = (id: string, body: Buffer) =>
			agent.put(`${path}/assets/${id}`).set('content-type', 'image/png').send(body).expect(200)
		await upload(
			'icono',
			png(8, 8, (x) => (x < 4 ? [255, 0, 0, 255] : [0, 0, 0, 0])),
		)
		await upload(
			'foto',
			png(160, 100, () => [...randomBytes(3), 255]),
		)
		await agent.patch(`${path}/vars`).send({ ventas: 7 }).expect(200)
		await agent.put(`${path}/template`).send(scene).expect(200)
		// las dos imágenes se pintan una vez antes de que llegue su asset: cada una cuenta un error
		await eventually(async () => expect(await dev!.state()).toMatchObject({ tpl: 'escena', assets: '2', errors: '2' }))
		await eventually(async () => expect(await dev!.cmd('!var ventas')).toBe('7'))
		expect(dev.received.filter((m) => m.type === 'frag').length).toBeGreaterThan(3)
		const acks = () => dev!.sent.filter((m) => m.type === 'ack')
		expect(acks().every((a) => a.ok)).toBe(true)
		expect(
			acks()
				.map((a) => a.id)
				.filter(Boolean)
				.sort(),
		).toEqual(['foto', 'icono'])
		expect(dev.sent.filter((m) => m.type === 'need')).toEqual([])

		// --- vars en tiempo real, y la pantalla pinta lo mismo que el renderizador de referencia
		await agent.patch(`${path}/vars`).send({ ventas: 12, marca: 'guardada' }).expect(200)
		await eventually(async () => expect(await dev!.cmd('!var ventas')).toBe('12'))
		const ppm = join(flash, 'frame.ppm')
		expect(await dev.cmd(`!frame ${ppm}`)).toMatch(/^172x320 [0-9a-f]{64}$/)
		const frame = await readFile(ppm)
		const rgb = frame.subarray(frame.length - 172 * 320 * 3)
		const preview = await agent.post(`${path}/preview`).send({ scale: 1 }).expect(200)
		const ref = PNG.sync.read(preview.body)
		expect([ref.width, ref.height]).toEqual([172, 320])
		let different = 0
		for (let i = 0; i < 172 * 320; i++)
			if ([0, 1, 2].some((c) => Math.abs(ref.data[i * 4 + c]! - rgb[i * 3 + c]!) > 3)) different++
		expect(different).toBe(0)

		// --- eventos en los dos sentidos y comandos
		await dev.cmd('!press 60')
		await eventually(async () => expect((await dev!.state()).pending).toBe('0'))
		const events = async () => (await agent.get(`${path}/events`).expect(200)).body
		await eventually(async () =>
			expect(await events()).toMatchObject([{ id: 1, name: 'boton', data: { ventas: 12, nota: 'a "b"' } }]),
		)
		await agent.post(`${path}/events`).send({ name: 'aviso' }).expect(202)
		await eventually(async () => expect(await dev!.cmd('!var avisos')).toBe('1'))
		await agent.post(`${path}/commands`).send({ op: 'brightness', percent: 33 }).expect(202)
		await eventually(async () => expect((await dev!.state()).brightness).toBe('33'))
		await agent.post(`${path}/commands`).send({ op: 'tz', offset: -18000 }).expect(202)
		await agent.post(`${path}/commands`).send({ op: 'info' }).expect(202)
		await eventually(async () => expect((await detail()).info).toMatchObject({ heap: 100000, rssi: -50, errors: 2 }))

		// --- reinicio: arranca sin red con lo último y luego solo le llegan las vars
		const before = await dev.state()
		const boot = dev.sent[0]!.boot
		await dev.off()
		dev = screen(flash, hardwareId)
		expect(await dev.state()).toMatchObject({ tpl: 'escena', rev: before.rev, assets: '2' })
		expect(await dev.cmd('!var marca')).toBe('guardada') // persist
		expect(await dev.cmd('!var ventas')).toBe('0') // lo demás vuelve con el servidor
		const closed = dev.connect(s.url, token.token)
		await eventually(async () => expect(await dev!.cmd('!var ventas')).toBe('12'))
		await sleep(400)
		expect(dev.received.map((m) => m.type)).toEqual(['vars'])
		expect(dev.sent[0]).toMatchObject({ type: 'hello', have: { tpl: { id: 'escena', rev: before.rev } } })
		expect(dev.sent[0]!.boot).not.toBe(boot)
		await dev.cmd('!press 60') // boot nuevo: el id 1 es un evento nuevo, no un reintento
		await eventually(async () => expect((await events()).map((e: Msg) => e.id)).toEqual([1, 1]))

		// --- 2.1 (la placa anuncia caps.ext): sin ui por el cable, constantes, listas y estado en vivo
		const extended: TemplateV2 = {
			id: 'ext',
			vars: { mesa: 0 },
			lists: { xs: [1, 2] },
			layers: [
				{ id: 'a', items: [] },
				{ id: 'b', items: [] },
			],
			rules: [{ on: 'btn0.short', do: [{ cycle: ['a', 'b'] }] }],
			ui: { title: 'Extendida' },
		}
		await agent
			.put(`${path}/constants`)
			.send({ constants: { mesa: 7 } })
			.expect(200)
		await agent.put(`${path}/template`).send(extended).expect(200)
		await eventually(async () => expect((await dev!.state()).tpl).toBe('ext'))
		expect(dev.received.findLast((m) => m.type === 'template')!.template).not.toHaveProperty('ui')
		await agent
			.patch(`${path}/vars`)
			.send({ xs: [5, 6] })
			.expect(200)
		await dev.cmd('!press 60')
		const { rev } = await detail()
		await eventually(async () =>
			expect((await agent.get(`${path}/state`).expect(200)).body).toMatchObject({
				online: true,
				state: { tpl: { id: 'ext', rev }, vars: { mesa: 7 }, lists: { xs: [5, 6] }, z: { a: 1, b: 0 } },
			}),
		)

		// --- el récord es de la placa: llega como evento y el servidor ni lo guarda ni lo pisa
		const flappy = JSON.parse(
			readFileSync(new URL('../../web/src/examples-v2/flappy.json', import.meta.url), 'utf8'),
		) as TemplateV2
		await agent.put(`${path}/template`).send(flappy).expect(200)
		await eventually(async () => expect((await dev!.state()).tpl).toBe('flappy'))
		// un tubo a punto de quedar atrás: puntúa en el primer fotograma y luego el pájaro cae
		await agent
			.patch(`${path}/vars`)
			.send({ tx: [12, 310, 440], estado: 1 })
			.expect(200)
		await eventually(async () => {
			await dev!.cmd('!advance 500')
			expect(await events()).toEqual(
				expect.arrayContaining([expect.objectContaining({ name: 'record', data: { puntos: 1, record: 1 } })]),
			)
		})
		expect((await detail()).vars).not.toHaveProperty('record')
		await agent
			.put(`${path}/constants`)
			.send({ constants: { mesa: 8 } }) // provoca un `vars replace`
			.expect(200)
		await eventually(async () => expect(await dev!.cmd('!var mesa')).toBe('8'))
		expect(await dev.cmd('!var record')).toBe('1')
		expect(dev.received.findLast((m) => m.type === 'vars')).toMatchObject({ mode: 'replace' })
		expect(dev.received.findLast((m) => m.type === 'vars')!.v).not.toHaveProperty('record')

		// --- revocación: el servidor cierra, la pantalla sigue enseñando lo suyo y no vuelve a entrar
		await agent.delete(`/api/v1/tokens/${token.id}`).expect(204)
		expect(await closed).toEqual({ code: 1008, reason: 'token revocado' })
		expect((await dev.state()).tpl).toBe('flappy')
		await expect(dev.connect(s.url, token.token)).rejects.toThrow('401')
	}, 90_000)
})
