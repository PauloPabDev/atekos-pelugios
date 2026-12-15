import { deflateSync, crc32 } from 'node:zlib'
import { decodeAsset, validateTemplate, type TemplateV2 } from '@atekos/shared/v2'
import { PNG } from 'pngjs'
import { describe, expect, it, vi } from 'vitest'
import type { Actor } from '../src/modules/devices/domain/policy'
import { initialTemplateV2 } from '../src/modules/displays/application/create-display'
import { PreviewDisplay } from '../src/modules/displays/application/mdp2/preview'
import { ReceiveEvent, toPairs } from '../src/modules/displays/application/mdp2/events'
import { makeActionDispatcher } from '../src/modules/displays/application/mdp2/actions'
import { syncDisplay, type Ack, type DeviceLink } from '../src/modules/displays/application/mdp2/sync'
import { SendCommand } from '../src/modules/displays/application/send-command'
import { convertImage } from '../src/modules/displays/infrastructure/convert-image'
import { RevokeToken } from '../src/modules/tokens/application/revoke-token'
import { makeCipher } from '../src/shared/crypto'

// Casos de uso de MDP2 sin Docker: fakes en memoria de los puertos.

const record = {
	id: 'p1',
	ownerId: 'u1',
	hardwareId: 'md-34B7DA01ABCD',
	name: 'Sala',
	protocol: 2 as const,
	activeTemplateId: 'escena',
	values: { a: 1 },
	constants: {},
	info: null,
	lastSeenAt: null,
	createdAt: '',
	updatedAt: '',
}

describe('ReceiveEvent', () => {
	const setup = (o: { duplicate?: boolean; slot?: boolean } = {}) => {
		const state = {
			isDuplicate: vi.fn(async () => !!o.duplicate),
			takeEventSlot: vi.fn(async () => o.slot ?? true),
			markEvent: vi.fn(async () => {}),
			nextGeneration: vi.fn(),
			saveState: vi.fn(),
			lastState: vi.fn(),
		}
		const eventLog = { appendDeviceEvent: vi.fn(async () => {}) }
		const hooks = { dispatch: vi.fn() }
		const useCase = new ReceiveEvent({ state, hooks, eventLog: eventLog as never })
		const run = () => useCase.execute(record, 7, { type: 'event', id: 3, name: 'b', data: { n: 1 }, uptime: 0 })
		return { run, state, eventLog, hooks }
	}

	it('nuevo: guarda, avisa al enganche de webhooks y marca; reintento: nada', async () => {
		const t = setup()
		await t.run()
		expect(t.eventLog.appendDeviceEvent).toHaveBeenCalledWith(
			expect.objectContaining({ displayId: 'p1', boot: 7, id: 3, data: [['n', 1]] }),
		)
		expect(t.hooks.dispatch).toHaveBeenCalledOnce()
		expect(t.state.markEvent).toHaveBeenCalledWith('p1', 7, 3)

		const dup = setup({ duplicate: true })
		await dup.run()
		expect(dup.eventLog.appendDeviceEvent).not.toHaveBeenCalled()
		expect(dup.hooks.dispatch).not.toHaveBeenCalled()
	})

	it('pasado el tope diario no guarda ni avisa, pero lo marca (se confirma)', async () => {
		const t = setup({ slot: false })
		await t.run()
		expect(t.eventLog.appendDeviceEvent).not.toHaveBeenCalled()
		expect(t.state.markEvent).toHaveBeenCalled()
	})

	it('si guardar falla no marca: el reintento de la pantalla lo vuelve a procesar', async () => {
		const t = setup()
		t.eventLog.appendDeviceEvent.mockRejectedValueOnce(new Error('mongo'))
		await expect(t.run()).rejects.toThrow('mongo')
		expect(t.state.markEvent).not.toHaveBeenCalled()
	})

	it('data: solo claves de variable y como mucho 1 KB', () => {
		const data = { $a: 1, 'b.c': 2, ok: 3, ...Object.fromEntries([...'defghi'].map((k) => [k, 'x'.repeat(200)])) }
		const pairs = toPairs(data)
		expect(pairs[0]).toEqual(['ok', 3])
		expect(Buffer.byteLength(JSON.stringify(pairs))).toBeLessThanOrEqual(1024)
		expect(pairs.length).toBeGreaterThan(3)
	})
})

describe('webhooks: cola y topes', () => {
	const cipher = makeCipher(Buffer.alloc(32).toString('base64'))
	const hook = {
		id: 'h',
		position: 0,
		on: 'b',
		name: 'b',
		enabled: true,
		method: 'POST' as const,
		url: 'https://x/',
		authType: 'none' as const,
		sign: true,
		signSecretEnc: cipher.encrypt('s'),
		applyResponseVars: true,
	}
	const setup = (list: () => Promise<(typeof hook)[]>) => {
		const counters = new Map<string, number>()
		const redis = {
			get: async (k: string) => counters.get(k),
			incr: async (k: string) => counters.set(k, (counters.get(k) ?? 0) + 1).get(k)!,
			expire: async () => {},
			del: async (k: string) => counters.delete(k),
		}
		const post = vi.fn(async () => Buffer.from(''))
		const logger = { warn: vi.fn() }
		const hooks = makeActionDispatcher({
			actions: { list, replace: vi.fn() },
			sender: { allows: vi.fn(), post, request: post as never },
			cipher,
			setVars: { execute: vi.fn() },
			redis: redis as never,
			logger: logger as never,
		})
		const dispatch = (id: number) => hooks.dispatch(record, { name: 'b', data: [], id, boot: 1 })
		return { dispatch, post, logger }
	}

	it('2 en vuelo y 20 en cola por usuario: lo demás se descarta sin bloquear', async () => {
		let open = () => {}
		const gate = new Promise<void>((resolve) => (open = resolve))
		const list = vi.fn(async () => {
			await gate
			return []
		})
		const t = setup(list)
		for (let i = 0; i < 100; i++) t.dispatch(i)
		expect(list).toHaveBeenCalledTimes(2)
		expect(t.logger.warn).toHaveBeenCalledTimes(78)
		open()
		await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(22))
	})

	it('30 entregas por minuto y pantalla', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		try {
			const t = setup(async () => [hook])
			for (let i = 0; i < 40; i++) {
				t.dispatch(i)
				await new Promise((r) => setImmediate(r))
			}
			expect(t.post).toHaveBeenCalledTimes(30)
		} finally {
			vi.useRealTimers()
		}
	})
})

describe('syncDisplay', () => {
	const template: TemplateV2 = { id: 'escena', layers: [{ id: 'a', items: [{ type: 'image', asset: 'icono' }] }] }
	const asset = { id: 'icono', hash: 'a'.repeat(16), fmt: 'idx', z: 'none', w: 1, h: 1, n: 1, bytes: 5 }
	const setup = (reply: (type: string) => Ack | null, msg = 1_000_000) => {
		const sent: string[] = []
		const deps = {
			repo: {
				findById: vi.fn(async () => record),
				listTemplatesV2: vi.fn(async () => [{ template, version: 1, rev: 'b'.repeat(16) }]),
			},
			assets: {
				list: vi.fn(async () => [asset]),
				find: vi.fn(async () => ({ ...asset, data: Buffer.from('APgA/wA=', 'base64') })),
			},
		}
		const link: DeviceLink = {
			info: {
				caps: { items: ['image'], fonts: [], fmts: ['idx'] },
				limits: { tpl: 65536, msg, assets: 1024, vars: 128, nodes: 4096, keys: 512 },
				display: { w: 172, h: 320, rot: 0, fps: 20, buttons: 0, touch: false },
			},
			tpl: null,
			assets: {},
			send: (m) => sent.push(m.type),
			request: async (m) => {
				sent.push(m.type)
				return reply(m.type)
			},
		}
		return { run: () => syncDisplay(deps as never, 'p1', link), sent, link }
	}
	const ok: Ack = { type: 'ack', of: 'asset', ok: true }

	it('plantilla → asset → vars, y lo ya cargado no se repite', async () => {
		const t = setup(() => ok)
		expect(await t.run()).toEqual([])
		expect(t.sent).toEqual(['template', 'asset', 'vars'])
		await t.run()
		expect(t.sent.slice(3)).toEqual(['vars'])
	})

	it('sin ack de la plantilla no manda nada más', async () => {
		const t = setup(() => null)
		expect(await t.run()).toBe('timeout')
		expect(t.sent).toEqual(['template'])
	})

	it('plantilla rechazada: sin assets, con vars; asset rechazado: sigue y lo apunta', async () => {
		const rejected = setup(() => ({ ...ok, ok: false, reason: 'limit' }))
		expect(await rejected.run()).toMatchObject([{ code: 'limit' }])
		expect(rejected.sent).toEqual(['template', 'vars'])

		const bad = setup((type) => (type === 'asset' ? null : ok))
		expect(await bad.run()).toMatchObject([{ code: 'storage_failed' }])
		expect(bad.sent).toEqual(['template', 'asset', 'vars'])
		expect(bad.link.assets).toEqual({})
	})

	it('lo que no cumple los límites de la pantalla no se envía', async () => {
		const t = setup(() => ok, 10)
		expect(await t.run()).toMatchObject([{ code: 'budget_exceeded' }])
		expect(t.sent).toEqual(['vars'])
	})
})

it('la plantilla inicial 2.x es válida con cualquier nombre', () => {
	for (const name of ['Sala', '{x}', '}{', 'ñ'.repeat(80), '=1+1'])
		expect(validateTemplate(initialTemplateV2(name)).ok).toBe(true)
})

it('los comandos 1.x (programas) se traducen a una pantalla 2.x', async () => {
	const publish = vi.fn(async () => {})
	const send = new SendCommand({
		repo: { findByHardwareId: async () => record } as never,
		presence: { isOnline: async () => true } as never,
		outbox: { publish, subscribe: vi.fn() },
		eventLog: { appendCommand: vi.fn() } as never,
	})
	const actor: Exclude<Actor, { kind: 'anonymous' }> = { kind: 'user', userId: 'u1' }
	await send.execute(actor, record.hardwareId, { type: 'display.brightness', percent: 20 })
	await send.execute(actor, record.hardwareId, { type: 'display.refresh' })
	expect(publish.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
		{ kind: 'cmd', cmd: { type: 'cmd', op: 'brightness', percent: 20 } },
		{ kind: 'resync' },
	])
})

it('revocar cierra los sockets solo si el token era de una pantalla (display:connect)', async () => {
	const publish = vi.fn(async () => {})
	const revoke = async (scopes: string[], displayId: string | null) => {
		publish.mockClear()
		await new RevokeToken({
			repo: { revoke: async () => ({ hash: 'h', displayId, scopes }) } as never,
			redis: { del: vi.fn() } as never,
			outbox: { publish, subscribe: vi.fn() },
		}).execute('u1', 't1')
		return publish.mock.calls.length
	}
	expect(await revoke(['display:connect'], 'p1')).toBe(1)
	expect(await revoke(['displays:write'], 'p1')).toBe(0)
	expect(await revoke(['devices:read'], null)).toBe(0)
})

describe('convertImage', () => {
	const png = (w: number, h: number, color: (x: number, y: number) => number[]) => {
		const img = new PNG({ width: w, height: h })
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) img.data.set(color(x, y), (y * w + x) * 4)
		return PNG.sync.write(img)
	}
	const fit = { frames: 1, fit: 'contain' as const }

	it('pocos colores → idx con alfa; contain deja transparente lo que sobra', () => {
		const red = png(4, 4, () => [255, 0, 0, 255])
		const d = decodeAsset(convertImage(red, { ...fit, w: 8, h: 4 }))
		expect(d).toMatchObject({ w: 8, h: 4, n: 1 })
		expect([...d.alpha.subarray(0, 8)]).toEqual([0, 0, 255, 255, 255, 255, 0, 0])
		expect(d.rgb565[2]).toBe(0xf800)
	})

	it('sin tamaño pedido se reduce hasta caber (320 de lado y 65536 píxeles)', () => {
		const big = png(2048, 1024, (x) => [x & 255, 0, 0, 255])
		const out = convertImage(big, fit)
		expect([out.w, out.h]).toEqual([320, 160])
		const strip = convertImage(
			png(300, 1200, () => [0, 0, 0, 255]),
			{ ...fit, frames: 4 },
		)
		expect(strip.w * strip.h * strip.n).toBeLessThanOrEqual(65536)
	})

	it('hostiles: tamaño, entrelazado, segunda cabecera, corrupta y fotogramas que no cuadran', () => {
		const code = (buf: Buffer, opts = {}) => {
			try {
				convertImage(buf, { ...fit, ...opts })
			} catch (err) {
				return (err as { code: string }).code
			}
		}
		const ok = png(4, 4, () => [1, 2, 3, 255])
		const chunk = (type: string, data: Buffer) => {
			const body = Buffer.concat([Buffer.from(type), data])
			const out = Buffer.alloc(body.length + 8)
			out.writeUInt32BE(data.length, 0)
			body.copy(out, 4)
			out.writeUInt32BE(crc32(body), body.length + 4)
			return out
		}
		const ihdr = (w: number, h: number, interlace: number) => {
			const b = Buffer.alloc(13)
			b.writeUInt32BE(w, 0)
			b.writeUInt32BE(h, 4)
			b.set([8, 6, 0, 0, interlace], 8)
			return chunk('IHDR', b)
		}
		const signature = ok.subarray(0, 8)
		// 64 MB de ceros en ~64 KB
		const bomb = chunk('IDAT', deflateSync(Buffer.alloc(64 * 1024 * 1024)))
		expect(code(Buffer.concat([signature, ihdr(100_000, 100_000, 0), bomb]))).toBe('image_too_large')
		expect(code(Buffer.concat([signature, ihdr(4, 4, 1), bomb]))).toBe('unsupported_image')
		expect(code(Buffer.concat([signature, ihdr(4, 4, 0), ihdr(30_000, 30_000, 0), bomb]))).toBe('unsupported_image')
		expect(code(ok.subarray(0, 40))).toBe('unsupported_image')
		expect(code(Buffer.from([0xff, 0xd8, 0xff, 0, 1, 2]))).toBe('unsupported_image')
		expect(code(ok, { frames: 3 })).toBe('unsupported_image')
		expect(code(ok, { w: 320, h: 320 })).toBe('image_too_large')
		// un IHDR pequeño con una bomba detrás: pngjs corta en el tamaño declarado y la rechaza
		expect(code(Buffer.concat([signature, ihdr(4, 4, 0), bomb, chunk('IEND', Buffer.alloc(0))]))).toBe(
			'unsupported_image',
		)
	})
})

describe('vista previa', () => {
	it('pasado el ritmo → 429, sin dibujar nada', async () => {
		const render = vi.fn()
		const preview = new PreviewDisplay({
			repo: { findByHardwareId: async () => record } as never,
			assets: {} as never,
			renderer: { render },
			redis: { incr: async () => 31, expire: async () => {} } as never,
		})
		const actor: Actor = { kind: 'user', userId: record.ownerId }
		await expect(preview.execute(actor, record.hardwareId, {})).rejects.toMatchObject({ status: 429 })
		expect(render).not.toHaveBeenCalled()
	})
})
