// MDP 2.4: brillo, acción alert, ui.desc, deriveTemplateDocs y pruneValues (SPEC-2.4 §5.2, §6.3, §8, §9)
/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { compileExpr } from './expr'
import { deriveTemplateDocs } from './docs'
import { createEngine, pruneValues } from './engine'
import { HelloMessage, type TemplateV2 } from './schemas'
import { requiredExt, usesExt, validateTemplate } from './validate'

const base = { layers: [] }
const codes = (t: unknown, o: Parameters<typeof validateTemplate>[1] = {}) => {
	const r = validateTemplate(t, o)
	return r.ok ? [] : r.issues.map((i) => `${i.code}${i.path}`)
}
const tpl = (extra: object): TemplateV2 => ({ id: 't', ...base, ...extra }) as TemplateV2

describe('brillo (§6.3)', () => {
	it('screen.brightness: 1–50, y el hello puede bajar el tope', () => {
		expect(codes(tpl({ screen: { brightness: 50 } }))).toEqual([])
		expect(codes(tpl({ screen: { brightness: 1 } }))).toEqual([])
		expect(codes(tpl({ screen: { brightness: 0 } }))).toEqual(['bad_range/screen/brightness'])
		expect(codes(tpl({ screen: { brightness: 2.5 } }))).toEqual(['bad_value/screen/brightness'])
		expect(codes(tpl({ screen: { brightness: '=5' } }))).toEqual(['bad_value/screen/brightness'])
		expect(codes(tpl({ screen: { brightness: 51 } }))).toEqual(['limit/screen/brightness'])
		expect(codes(tpl({ screen: { brightness: 30 } }), { limits: { brightness: 20 } })).toEqual([
			'limit/screen/brightness',
		])
		expect(codes(tpl({ screen: { brightness: 60 } }), { limits: { brightness: 100 } })).toEqual([])
	})

	it('$brightness existe, es ext 2 y no se confunde con $b0…', () => {
		expect(compileExpr('$brightness+1').ok).toBe(true)
		const t = tpl({ rules: [{ on: 'start', do: [{ brightness: '=$brightness+10' }] }] })
		expect(codes(t)).toEqual([])
		expect(requiredExt(t)).toBe(2)
		expect(usesExt(t)).toBe(true)
		expect(codes(t, { caps: { ext: 1 } })).toEqual(['unsupported_by_device/rules/0/do/0/brightness'])
		expect(codes(t, { caps: { ext: 2 } })).toEqual([])
		expect(requiredExt(tpl({ rules: [{ on: 'start', do: [{ brightness: 20 }] }] }))).toBe(0) // la acción es 2.0
	})

	it('hello admite caps.ext = 2 y limits.brightness', () => {
		const hello = {
			type: 'hello',
			protocol: 2,
			deviceId: 'md-0123456789ab',
			boot: 1,
			fw: '2.4.0',
			display: { w: 172, h: 320, rot: 0, fps: 20, buttons: 1, touch: false },
			caps: { items: [], fonts: [], fmts: [], ext: 2 },
			limits: { tpl: 1, msg: 1, assets: 1, vars: 1, nodes: 1, keys: 1, brightness: 50 },
			have: { tpl: null, assets: {} },
		}
		const r = HelloMessage.parse(hello)
		expect([r.caps.ext, r.limits.brightness]).toEqual([2, 50])
	})

	it('el motor: la plantilla fija el brillo y vale solo mientras está activa', () => {
		const a = createEngine(tpl({ screen: { brightness: 20 } }), { baseBrightness: 40 })
		expect([a.brightness, a.baseBrightness]).toEqual([20, 40])
		a.setBaseBrightness(35)
		expect([a.brightness, a.baseBrightness]).toEqual([35, 35])
		a.advance(10)
		const b = createEngine(tpl({ id: 'u', rules: [{ on: 'start', do: [{ brightness: 15 }] }] }), {
			baseBrightness: a.baseBrightness,
		})
		expect([b.brightness, b.baseBrightness]).toEqual([15, 35])
		expect(createEngine(tpl({}), { baseBrightness: b.baseBrightness }).brightness).toBe(35)
		expect(createEngine(tpl({})).brightness).toBe(100)
		expect(b.state().brightness).toBe(15)
	})
})

describe('acción alert (§5.2)', () => {
	const alert = (a: object) => tpl({ rules: [{ on: 'start', do: [a] }] })

	it('valida code, level, msg y cuenta como acción', () => {
		expect(codes(alert({ alert: 'ok_1', level: 'warn', msg: 'hola' }))).toEqual([])
		expect(codes(alert({ alert: 'ok', msg: 'hola', if: 'a' }))).toEqual([])
		expect(codes(alert({ alert: 'Mal', msg: 'x' }))).toEqual(['bad_id/rules/0/do/0/alert'])
		expect(codes(alert({ alert: 'a'.repeat(25), msg: 'x' }))).toEqual(['bad_id/rules/0/do/0/alert'])
		expect(codes(alert({ alert: 'ok', level: 'fatal', msg: 'x' }))).toEqual(['bad_value/rules/0/do/0/level'])
		expect(codes(alert({ alert: 'ok' }))).toEqual(['missing/rules/0/do/0/msg'])
		expect(codes(alert({ alert: 'ok', msg: 'x'.repeat(81) }))).toEqual(['limit/rules/0/do/0/msg'])
		expect(codes(alert({ alert: 'ok', msg: 'x'.repeat(80) }))).toEqual([])
		expect(codes(alert({ alert: 'ok', msg: 'é'.repeat(41) }))).toEqual(['limit/rules/0/do/0/msg'])
		expect(codes(alert({ alert: 'ok', msg: '{nada(}' }))).toEqual(['expr_unknown_fn/rules/0/do/0/msg'])
		expect(codes(alert({ alert: 'ok', msg: '=1+' }))).toEqual(['expr_syntax/rules/0/do/0/msg'])
		expect(codes(alert({ alert: 'ok', msg: 'x', set: {} }))).toEqual(['bad_value/rules/0/do/0'])
		expect(codes(alert({ alert: 'ok', msg: 'x', brightness: 3 }))).toEqual(['bad_value/rules/0/do/0'])
		expect(requiredExt(alert({ alert: 'ok', msg: 'x' }))).toBe(2)
	})

	it('máximo 8 por plantilla (también dentro de funciones) y ext 2', () => {
		const eight = Array.from({ length: 8 }, (_, i) => ({ alert: `a${i}`, msg: 'x' }))
		expect(codes(tpl({ rules: [{ on: 'start', do: eight }] }))).toEqual([])
		expect(codes(tpl({ rules: [{ on: 'start', do: [...eight, { alert: 'z', msg: 'x' }] }] }))).toEqual(['limit/rules'])
		const split = tpl({ rules: [{ on: 'start', do: eight }], functions: { f: [{ alert: 'z', msg: 'x' }] } })
		expect(codes(split)).toEqual(['limit/rules'])
		expect(codes(alert({ alert: 'ok', msg: 'x' }), { caps: { ext: 1 } })).toEqual([
			'unsupported_by_device/rules/0/do/0',
		])
	})

	it('el motor emite la alerta ya evaluada (la limita el canal, no el motor)', () => {
		const e = createEngine(
			tpl({
				vars: { n: 3, big: 'é'.repeat(30) },
				rules: [
					{
						on: 'event',
						name: 'go',
						do: [
							{ alert: 'uno', level: 'warn', msg: 'n={n}' },
							{ alert: 'dos', msg: '=n*2' },
							{ alert: 'tres', msg: 'x', if: 'n>9' },
							{ alert: 'cuatro', level: 'error', msg: '{big}{big}' },
						],
					},
				],
			}),
		)
		expect(e.takeAlerts()).toEqual([])
		e.event('go')
		e.event('go')
		const got = e.takeAlerts()
		expect(got).toHaveLength(6)
		expect(got.slice(0, 3)).toEqual([
			{ code: 'uno', level: 'warn', msg: 'n=3' },
			{ code: 'dos', level: 'info', msg: '6' },
			{ code: 'cuatro', level: 'error', msg: 'é'.repeat(40) },
		])
		expect(e.takeAlerts()).toEqual([])
		expect(e.errors).toBe(0)
	})
})

describe('ui.desc (§9)', () => {
	const ui = (u: object) => tpl({ ui: u })
	it('límites de 160 y 80 caracteres', () => {
		expect(codes(ui({ desc: 'ñ'.repeat(160), inputs: { a: { type: 'number', desc: 'ñ'.repeat(80) } } }))).toEqual([])
		expect(codes(ui({ desc: 'ñ'.repeat(161) }))).toEqual(['limit/ui/desc'])
		expect(codes(ui({ inputs: { a: { type: 'number', desc: 'x'.repeat(81) } } }))).toEqual(['limit/ui/inputs/a/desc'])
		expect(codes(ui({ desc: 3 }))).toEqual(['bad_value/ui/desc'])
	})
})

describe('pruneValues y cambio de plantilla (§8)', () => {
	it('pruneValues deja lo declarado en vars y lists', () => {
		const t = { vars: { a: 0, b: '' }, lists: { l: [0, 0] } }
		expect(pruneValues({ a: 1, x: 2, l: [1, 2], y: 3 }, t)).toEqual({ values: { a: 1, l: [1, 2] }, pruned: ['x', 'y'] })
		expect(pruneValues({}, {})).toEqual({ values: {}, pruned: [] })
		expect(pruneValues({ toString: 1 }, {}).pruned).toEqual(['toString'])
	})

	it('mismo id conserva lo declarado; otro id vuelve a lo inicial y no hereda persist', () => {
		const v1 = tpl({ vars: { a: 0, b: 0 }, persist: ['a'], lists: { l: [0, 0, 0] } })
		const e1 = createEngine(v1)
		e1.setVars('set', { a: 5, b: 6, l: [1, 2, 3], extra: 9 })
		const prev = e1.state()
		const v2 = tpl({ vars: { a: 0, c: 9 }, persist: ['a'], lists: { l: [0, 0] } })
		const same = createEngine(v2, { previous: prev, persisted: { a: 77 } })
		expect(same.vars()).toEqual({ a: 5, c: 9 })
		expect(same.lists()).toEqual({ l: [1, 2] })
		const other = createEngine({ ...v2, id: 'otra' }, { previous: prev, persisted: { a: 77 } })
		expect(other.vars()).toEqual({ a: 0, c: 9 })
		expect(other.lists()).toEqual({ l: [0, 0] })
		// sin `previous` (arranque): lo guardado en flash sí vale
		expect(createEngine(v2, { persisted: { a: 77 } }).vars().a).toBe(77)
	})
})

describe('deriveTemplateDocs (§9)', () => {
	const t = tpl({
		id: 'termo',
		vars: { temp: 20, label: 'Sala', on: false, tint: '#112233', raw: null },
		persist: ['temp'],
		lists: { hist: { size: 3, fill: 1 } },
		rules: [
			{ on: 'event', name: 'sube', do: [{ send: 'ack', data: { v: 1 } }] },
			{ on: 'event', name: 'sube', do: [] },
			{ on: 'btn0.short', do: [{ if: 'on', then: [{ send: 'toggle', data: { a: 1, b: 2 } }] }] },
			{ on: 'btn0.long', do: [{ after: 10, id: 'x', do: [{ send: 'ack', data: { w: '=temp' } }] }] },
			{ on: 'start', do: [] },
		],
		functions: { f: [{ send: 'desde_fn' }] },
		screen: { brightness: 20 },
		ui: {
			title: 'Termostato',
			desc: 'Muestra la temperatura',
			inputs: {
				temp: { type: 'number', label: 'Temperatura', desc: 'En grados', min: 10, max: 30, step: 5 },
				tint: { type: 'color' },
				label: { type: 'text', options: ['Sala', 'Cocina'] },
				hist: { type: 'list', label: 'Histórico' },
			},
			presets: [{ name: 'Subir', event: 'sube', vars: { temp: 25 } }],
			buttons: { 'btn0.short': 'Alternar' },
		},
	})

	it('resumen completo', () => {
		const valid = validateTemplate(t)
		expect(valid.ok ? [] : valid.issues).toEqual([])
		const d = deriveTemplateDocs(t)
		expect(d).toMatchObject({
			templateId: 'termo',
			title: 'Termostato',
			short: 'Muestra la temperatura',
			brightness: 20,
			listens: [{ event: 'sube', label: 'Subir' }],
			sends: [
				{ event: 'ack', fields: ['v', 'w'] },
				{ event: 'toggle', fields: ['a', 'b'] },
				{ event: 'desde_fn', fields: [] },
			],
			buttons: [{ trigger: 'btn0.short', label: 'Alternar' }, { trigger: 'btn0.long' }],
			presets: [{ name: 'Subir', event: 'sube', vars: { temp: 25 } }],
			lists: [{ name: 'hist', size: 3, initial: [1, 1, 1], label: 'Histórico', example: [2, 1, 1] }],
		})
		expect(d.vars).toEqual([
			{
				name: 'temp',
				type: 'number',
				initial: 20,
				persist: true,
				label: 'Temperatura',
				desc: 'En grados',
				min: 10,
				max: 30,
				step: 5,
				example: 25,
			},
			{ name: 'label', type: 'text', initial: 'Sala', persist: false, options: ['Sala', 'Cocina'], example: 'Cocina' },
			{ name: 'on', type: 'bool', initial: false, persist: false, example: true },
			{ name: 'tint', type: 'color', initial: '#112233', persist: false, example: '#ff0000' },
			{ name: 'raw', type: 'any', initial: null, persist: false, example: 1 },
		])
	})

	it('sin ui: valores por defecto y nada inventado', () => {
		const d = deriveTemplateDocs(tpl({ id: 'plano', vars: { n: 0 } }))
		expect(d).toEqual({
			templateId: 'plano',
			title: 'plano',
			short: '',
			vars: [{ name: 'n', type: 'number', initial: 0, persist: false, example: 1 }],
			lists: [],
			listens: [],
			sends: [],
			buttons: [],
			presets: [],
		})
	})
})

describe('ejemplo termometro (alert + screen.brightness + ui.desc)', () => {
	const file = fileURLToPath(
		new URL('../../../../../MetaDisplay-C6/protocol-v2/examples/termometro.json', import.meta.url),
	)
	it.skipIf(!existsSync(file))('es válido (ext 2), alerta al pasar el límite y se documenta solo', () => {
		const t = JSON.parse(readFileSync(file, 'utf8')) as TemplateV2
		const valid = validateTemplate(t, { caps: { ext: 2 } })
		expect(valid.ok ? [] : valid.issues).toEqual([])
		expect(codes(t, { caps: { ext: 1 } })).toEqual(['unsupported_by_device/screen/brightness'])
		const e = createEngine(t, { baseBrightness: 18 })
		expect(e.brightness).toBe(25)
		e.setVars('set', { temp: 31 })
		expect(e.takeAlerts()).toEqual([{ code: 'temp_alta', level: 'warn', msg: 'Pasó de 30 ° (31.0 °)' }])
		e.setVars('set', { temp: 20 })
		expect(e.takeAlerts()).toEqual([{ code: 'temp_ok', level: 'info', msg: 'Volvió a la normalidad' }])
		e.button(0, 'down')
		e.button(0, 'up')
		expect(e.brightness).toBe(35)
		expect(e.errors).toBe(0)
		const d = deriveTemplateDocs(t)
		expect(d.sends).toEqual([{ event: 'reconocido', fields: ['temp'] }])
		expect(d.buttons.map((b) => b.label)).toEqual(['Más brillo', 'Reconocer'])
		expect(d.vars.find((v) => v.name === 'limite')).toMatchObject({ persist: true, desc: expect.any(String) })
	})
})
