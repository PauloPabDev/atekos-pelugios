// Lo que los vectores de render no cubren: API, topes en ejecución, mezcla y errores.
import { describe, expect, it } from 'vitest'
import ventas from './__vectors__/examples/ventas.json'
import { encodeAsset } from './assets'
import { createEngine, renderPreview, toRGBA } from './engine'
import { TemplateSchema, type TemplateV2 } from './schemas'

const tpl = (t: object): TemplateV2 => TemplateSchema.parse({ id: 't', layers: [], ...t })
const items = (...list: object[]) => ({ layers: [{ id: 'a', items: list }] })
const rect = (fill: string, more: object = {}) => ({ type: 'rect', x: 0, y: 0, w: 2, h: 2, fill, ...more })

describe('motor', () => {
	it('mezcla A.3: blanco al 50 % sobre negro, y capa × elemento con div255', () => {
		const half = createEngine(tpl(items(rect('#FFF', { alpha: 0.5 })))).render()
		expect([half.pixels[0], half.blended]).toEqual([0x8410, true])
		const both = tpl({ layers: [{ id: 'a', opacity: 0.5, items: [rect('#FFFFFF80')] }] })
		// alfa = div255(128·128) = 64 → r5 = 64>>3, g6 = 64>>2
		expect(createEngine(both).render().pixels[0]).toBe((8 << 11) | (16 << 5) | 8)
		expect(createEngine(tpl(items(rect('#FFF')))).render().blended).toBe(false)
	})

	it('toRGBA replica bits y renderPreview aplica vars, t y rot', () => {
		expect([...toRGBA(Uint16Array.from([0xffff, 0x8410]))]).toEqual([255, 255, 255, 255, 132, 130, 132, 255])
		const a = renderPreview(ventas as TemplateV2)
		const b = renderPreview(ventas as TemplateV2, { vars: { ventas: 50 }, t: 2000, rot: 90 })
		expect([a.w, a.h, b.w, b.h]).toEqual([172, 320, 320, 172])
		const moving = tpl(items(rect('#FFF', { x: '=$t/10' })))
		expect(renderPreview(moving, { t: 1000 }).pixels.indexOf(0xffff)).toBe(100)
		expect(renderPreview(moving, { t: 86_400_000 }).pixels.indexOf(0xffff)).toBe(-1)
	})

	it('render es puro: dos llamadas dan lo mismo y no comparten memoria', () => {
		const e = createEngine(ventas as TemplateV2)
		const a = e.render()
		a.pixels[0] = 1234
		expect(e.render().pixels[0]).not.toBe(1234)
		expect(e.errors).toBe(0)
	})

	it('hora local con tz; sin `now` es 0', () => {
		const t = tpl({
			vars: { s: '' },
			rules: [{ on: 'event', name: 'x', do: [{ set: { s: "=$hh+':'+$mm+' '+$dow+' '+$year+' '+$now" } }] }],
		})
		const at = (now?: number) => {
			const e = createEngine(t, { now, tzOffset: -21600 })
			e.advance(60_000)
			e.event('x')
			return e.vars().s
		}
		expect(at(1765500000)).toBe('18:41 4 2025 1765500060')
		expect(at()).toBe('0:0 0 0 0')
	})

	it('persist: restaura y devuelve solo lo declarado y no escrito por líneas de tiempo', () => {
		const t = tpl({
			vars: { n: 0, x: 0, otra: 1 },
			persist: ['n', 'x'],
			timelines: { l: { dur: 100, tracks: [{ var: 'x', keys: [[0, 1]] }] } },
		})
		const e = createEngine(t, { persisted: { n: 7, otra: 9 } })
		expect([e.vars(), e.persisted()]).toEqual([{ n: 7, x: 0, otra: 1 }, { n: 7 }])
		// §10.5: un guardado de otro tipo no se restaura
		expect(createEngine(t, { persisted: { n: 'siete' } }).vars().n).toBe(0)
	})

	it('topes: 128 variables y 1024 acciones por tick', () => {
		const set = Object.fromEntries(Array.from({ length: 130 }, (_, i) => [`v${i}`, 1]))
		const many = createEngine(tpl({ rules: [{ on: 'start', do: [{ set }] }] }))
		expect([Object.keys(many.vars()).length, many.errors]).toEqual([128, 2])
		const rule = { on: 'event', name: 'x', do: Array.from({ length: 32 }, () => ({ inc: 'n' })) }
		const e = createEngine(tpl({ vars: { n: 0 }, rules: Array.from({ length: 40 }, () => rule) }))
		e.event('x')
		expect([e.vars().n, e.errors]).toEqual([1024, 1])
		e.event('x')
		expect([e.vars().n, e.errors]).toEqual([2048, 2])
	})

	it('assets: ausente o corrupto no dibuja y cuenta un error', () => {
		const image = tpl(items({ type: 'image', asset: 'a' }))
		const missing = createEngine(image)
		missing.render()
		missing.render()
		expect(missing.errors).toBe(1)
		const good = encodeAsset(new Uint8Array([255, 0, 0, 255]), 1, 1, 1)
		expect(createEngine(image, { assets: { a: good } }).render().pixels[0]).toBe(0xf800)
		const bad = createEngine(image, { assets: { a: { ...good, hash: '0'.repeat(16) } } })
		expect([bad.render().pixels[0], bad.errors]).toEqual([0, 2])
	})

	it('rnd es reproducible y se puede inyectar', () => {
		const t = tpl({ vars: { r: 0 }, rules: [{ on: 'start', do: [{ set: { r: '=rnd(1000)' } }] }] })
		expect(createEngine(t).vars()).toEqual(createEngine(t).vars())
		expect(createEngine(t, { rnd: () => 0.5 }).vars().r).toBe(500)
	})

	it('change no se dispara si el valor vuelve dentro de las mismas acciones; seek en pausa no escribe', () => {
		const e = createEngine(
			tpl({
				vars: { a: 0, n: 0, x: 0 },
				timelines: {
					l: {
						dur: 100,
						tracks: [
							{
								var: 'x',
								keys: [
									[0, 0],
									[100, 100],
								],
							},
						],
					},
				},
				rules: [
					{ on: 'event', name: 'x', do: [{ set: { a: 1 } }, { set: { a: 0 } }, { seek: 'l', to: 50 }] },
					{ on: 'change', var: 'a', do: [{ inc: 'n' }] },
				],
			}),
		)
		e.event('x')
		expect(e.vars()).toEqual({ a: 0, n: 0, x: 0 })
	})
})
