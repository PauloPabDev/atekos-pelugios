// Las novedades 2.1 (§18). Los vectores portables están en __vectors__/ext21.json.
/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import capas from './__vectors__/examples/capas.json'
import flappy from './__vectors__/examples/flappy.json'
import ext from './__vectors__/ext21.json'
import { createEngine, renderPreview, type Engine, type ServerVars } from './engine'
import { compileExpr, compileText, createScope, evalExpr, evalText, type Value } from './expr'
import { ClientMessage, CmdMessage, ServerMessage, TemplateSchema, stripUi, type TemplateV2 } from './schemas'
import { usesExt, validateTemplate, validateVars } from './validate'

const tpl = (t: object): TemplateV2 => TemplateSchema.parse({ id: 't', layers: [], ...t })
const layer = (id: string, more: object = {}) => ({ id, items: [], ...more })
const start = (actions: object[], more: object = {}) =>
	createEngine(tpl({ rules: [{ on: 'start', do: actions }], ...more }))
const issue = (t: object) => {
	const r = validateTemplate({ id: 't', layers: [layer('a'), layer('b')], ...t })
	return r.ok ? '' : `${r.issues[0]!.code} ${r.issues[0]!.path}`
}
const rule = (...actions: object[]) => ({ rules: [{ on: 'start', do: actions }] })
const value = (src: string, defs?: Record<string, string>) => {
	const r = compileExpr(src, defs)
	return r.ok ? evalExpr(r.expr, createScope({ lists: { l: [4, 5, 6] } })) : r.error.code
}

interface Step {
	advance?: number
	button?: { n: number; edge: 'down' | 'up' }
	event?: { name: string; v?: ServerVars }
	vars?: ServerVars
	mode?: 'set' | 'replace'
	expectVars?: Record<string, Value>
	expectLists?: Record<string, number[]>
	expectOrder?: string[]
	expectZ?: Record<string, number>
	expectErrors?: number
}

function check(e: Engine, s: Step, at: string) {
	if (s.advance !== undefined) e.advance(s.advance)
	if (s.vars) e.setVars(s.mode ?? 'set', s.vars)
	if (s.event) e.event(s.event.name, s.event.v)
	if (s.button) e.button(s.button.n, s.button.edge)
	for (const [k, want] of Object.entries(s.expectVars ?? {})) expect(e.vars()[k] ?? null, `${at}: ${k}`).toBe(want)
	for (const [k, want] of Object.entries(s.expectLists ?? {})) expect(e.lists()[k], `${at}: ${k}`).toEqual(want)
	if (s.expectOrder) expect(e.order(), at).toEqual(s.expectOrder)
	if (s.expectZ) expect(e.state().z, at).toEqual(s.expectZ)
	if (s.expectErrors !== undefined) expect(e.errors, `${at}: errores`).toBe(s.expectErrors)
}

describe('vectores ext21', () => {
	it.each(ext.expr)('expr: $name', (c) => {
		const r = compileExpr(c.src, c.defs as unknown as Record<string, string> | undefined)
		if (!r.ok) throw new Error(r.error.message)
		const scope = createScope({
			lists: c.lists as unknown as Record<string, number[]>,
			builtins: c.builtins as unknown as Record<string, Value>,
		})
		expect(evalExpr(r.expr, scope)).toBe(c.expect)
		expect(scope.errors).toBe(0)
	})

	it.each(ext.scenarios)('escenario: $name', (c) => {
		const valid = validateTemplate(c.template)
		expect(valid.ok ? [] : valid.issues).toEqual([])
		const e = createEngine(c.template as unknown as TemplateV2, { deviceId: c.deviceId })
		;(c.steps as unknown as Step[]).forEach((s, n) => check(e, s, `${c.name} paso ${n}`))
	})

	const source = fileURLToPath(new URL('../../../../../MetaDisplay-C6/protocol-v2/', import.meta.url))
	it.skipIf(!existsSync(source)).each([
		['conformance/ext21.json', 'ext21.json'],
		['examples/flappy.json', 'examples/flappy.json'],
		['examples/capas.json', 'examples/capas.json'],
	])('%s es idéntico a la copia vendorizada', (original, copy) => {
		expect(readFileSync(new URL(`./__vectors__/${copy}`, import.meta.url), 'utf8')).toBe(
			readFileSync(source + original, 'utf8'),
		)
	})
})

describe('expresiones 2.1', () => {
	it('defs: paréntesis, anidados, en huecos; los límites valen tras expandir', () => {
		expect(value('a*2', { a: '1+2' })).toBe(6)
		expect(value('b', { a: '1+2', b: 'a*a' })).toBe(9)
		expect(value('max(1,2)', { max: '9' })).toBe(2) // una llamada no es un def
		expect(value("'a'+a", { a: '1' })).toBe('a1')
		const text = compileText('n={a}', { a: '1+1' })
		expect(text.ok && evalText(text.text, createScope())).toBe('n=2')
		expect(value('a', { a: 'b', b: 'a' })).toBe('bad_value')
		const chain = (n: number) =>
			Object.fromEntries(Array.from({ length: n }, (_, i) => [`d${i}`, i ? `d${i - 1}` : '1']))
		expect(value('d7', chain(8))).toBe(1)
		expect(value('d8', chain(9))).toBe('expr_too_long')
		expect(value('a+a+a', { a: `1${' '.repeat(80)}` })).toBe('expr_too_long') // 200 caracteres
		// bomba de expansión: se corta sin recorrerla
		const bomb = Object.fromEntries(
			Array.from({ length: 8 }, (_, i) => [`d${i}`, i ? `d${i - 1}+`.repeat(40) + '1' : '1']),
		)
		expect(value('d7', bomb)).toBe('expr_too_long')
	})

	it('rand: incluye los extremos, redondea e intercambia', () => {
		const run = (src: string, u: number) => {
			const r = compileExpr(src)
			return r.ok && evalExpr(r.expr, createScope({ rnd: () => u }))
		}
		expect([run('rand(1,6)', 0), run('rand(1,6)', 0.999), run('rand(6,1)', 0), run('rand(0.5,1.4)', 0.99)]).toEqual([
			1, 6, 1, 1,
		])
		const dep = (src: string) => {
			const r = compileExpr(src)
			return r.ok && r.timeDep
		}
		expect(['rand(1,2)', 'noise(1)', 'hit(0,0,1,1,0,0,1,1)', 'dist(0,0,1,1)', '$uid'].map(dep)).toEqual([
			true,
			false,
			false,
			false,
			false,
		])
	})

	it('at y size exigen el nombre literal', () => {
		expect([value("at('l',1.4)"), value("at('l',9)"), value("at('l',-1)"), value("size('l')")]).toEqual([5, 0, 0, 3])
		expect(value('at(x,0)')).toBe('bad_value')
		expect(value("at('l'+'',0)")).toBe('bad_value')
	})
})

describe('motor 2.1', () => {
	it('cycle reparte huecos, respeta las no listadas y by negativo deshace', () => {
		const t = tpl({
			layers: [layer('a', { z: 0 }), layer('b', { z: 0 }), layer('x', { z: 1 }), layer('c', { z: 5 })],
			rules: [
				{ on: 'event', name: 'next', do: [{ cycle: ['c', 'a', 'b'] }] },
				{ on: 'event', name: 'prev', do: [{ cycle: ['a', 'b', 'c'], by: -1 }] },
				{ on: 'event', name: 'no', do: [{ cycle: ['a', 'b', 'c'], by: 3 }] },
			],
		})
		const e = createEngine(t)
		e.event('no')
		expect(e.state().z).toEqual({})
		e.event('next') // a(0) b(0) c(5) → huecos 0,1,5
		expect(e.state().z).toEqual({ a: 1, b: 5, c: 0 })
		expect(e.order()).toEqual(['c', 'a', 'x', 'b'])
		e.event('prev')
		expect(e.order()).toEqual(['a', 'b', 'x', 'c'])
	})

	it('for: límites una vez, redondeo, máximo 256, guarda y presupuesto', () => {
		const loop = (from: unknown, to: unknown, more: object = {}) =>
			start([{ for: 'i', from, to, do: [{ inc: 'n' }], ...more }], { vars: { n: 0 } })
		expect(loop(0.4, 2.5).vars()).toEqual({ n: 4, i: 3 })
		expect(loop(3, 2).vars()).toEqual({ n: 0 })
		expect(loop('=n', '=n+2').vars().n).toBe(3)
		expect([loop(0, 999).vars().n, loop(0, 999).errors]).toEqual([256, 0])
		expect(loop(0, 9, { if: 'false' }).vars()).toEqual({ n: 0 })
		const big = start([{ for: 'i', from: 1, to: 256, do: Array(5).fill({ inc: 'n' }) }], { vars: { n: 0 } })
		// 1 (for) + 170 vueltas de 6 + 1 vuelta + 2 = 1024
		expect([big.vars().n, big.vars().i, big.errors]).toEqual([852, 171, 1])
	})

	it('call: args antes de asignar y profundidad 4', () => {
		const swap = start([{ call: 'f', args: { a: '=b', b: '=a' } }], {
			vars: { a: 1, b: 2 },
			functions: { f: [] },
		})
		expect(swap.vars()).toEqual({ a: 2, b: 1 })
		const deep = Object.fromEntries(
			[1, 2, 3, 4, 5].map((i) => [`f${i}`, [{ inc: 'n' }, ...(i < 5 ? [{ call: `f${i + 1}` }] : [])]]),
		)
		const e = start([{ call: 'f1' }], { vars: { n: 0 }, functions: deep })
		expect([e.vars().n, e.errors]).toEqual([4, 1])
	})

	it('then/else, put, fill y after dentro de for', () => {
		const e = createEngine(
			tpl({
				vars: { n: 0, r: '' },
				lists: { l: { size: 3, fill: 7 } },
				rules: [
					{
						on: 'start',
						do: [
							{ if: 'n>0', then: [{ set: { r: 'sí' } }], else: [{ set: { r: 'no' } }] },
							{ put: 'l', i: 1.4, v: '12' },
							{ put: 'l', i: 3, v: 1 },
							{ for: 'i', from: 0, to: 0, do: [{ after: 10, id: 'x', do: [{ fill: 'l', v: true }] }] },
						],
					},
				],
			}),
		)
		expect([e.vars().r, e.lists().l]).toEqual(['no', [7, 12, 7]])
		e.advance(10)
		expect(e.lists().l).toEqual([1, 1, 1])
	})

	it('listas desde el servidor: copiar, rellenar con 0, null, replace y arreglos ajenos', () => {
		const e = createEngine(tpl({ vars: { n: 0 }, lists: { l: [1, 2, 3] } }))
		e.setVars('set', { l: [9] })
		expect(e.lists().l).toEqual([9, 0, 0])
		e.setVars('set', { l: [4, 5, 6, 7] })
		expect(e.lists().l).toEqual([4, 5, 6])
		e.setVars('set', { l: null })
		expect(e.lists().l).toEqual([1, 2, 3])
		e.event('x', { l: [8, 8, 8] })
		e.setVars('replace', {})
		expect([e.lists().l, e.errors]).toEqual([[1, 2, 3], 0])
		e.setVars('set', { n: [1], l: 5 })
		expect([e.vars(), e.lists().l, e.errors]).toEqual([{ n: 0 }, [1, 2, 3], 2])
	})

	it('seed: secuencia de xorshift32 que el dibujo no consume', () => {
		const t = tpl({
			vars: { a: 0 },
			layers: [{ id: 'l', items: [{ type: 'rect', x: '=rnd(9)', w: 1, h: 1 }] }],
			rules: [
				{ on: 'start', do: [{ seed: 42 }] },
				{ on: 'event', name: 'x', do: [{ set: { a: '=rand(0,999999)' } }] },
			],
		})
		const run = (renders: number) => {
			const e = createEngine(t)
			for (let i = 0; i < renders; i++) e.render()
			e.event('x')
			return e.vars().a
		}
		let s = (42 ^ 0x9e3779b9) >>> 0
		s ^= s << 13
		s ^= s >>> 17
		s ^= s << 5
		expect([run(0), run(5)]).toEqual(Array(2).fill(Math.floor(((s >>> 0) / 2 ** 32) * 1e6)))
	})

	it('frame corre en cada tick de reloj, no con mensajes ni botones', () => {
		const e = createEngine(tpl({ vars: { n: 0 }, rules: [{ on: 'frame', do: [{ inc: 'n' }] }] }))
		e.button(0, 'down')
		e.setVars('set', {})
		expect(e.vars().n).toBe(0)
		e.advance(50)
		e.advance(0)
		expect(e.vars().n).toBe(2)
	})

	it('$id, $uid y state con la forma de §18.10', () => {
		const t = tpl({ vars: { s: '' }, lists: { l: [1] }, ui: { title: 'x' } })
		const e = createEngine(t, { deviceId: 'md-0000deadbeef' })
		e.event('x', { s: 'hola' })
		e.advance(2500)
		const state = e.state()
		expect(ClientMessage.parse(state)).toEqual(state)
		expect(state).toMatchObject({ vars: { s: 'hola' }, lists: { l: [1] }, z: {}, fps: 20, uptime: 2 })
		const ids = tpl({ vars: { a: '', b: 0 }, rules: [{ on: 'start', do: [{ set: { a: '=$id', b: '=$uid' } }] }] })
		expect(createEngine(ids, { deviceId: 'md-0000deadbeef' }).vars()).toEqual({ a: 'md-0000deadbeef', b: 0xdeadbeef })
		expect(createEngine(ids).vars()).toEqual({ a: '', b: 0 })
	})
})

describe('validación 2.1', () => {
	it.each<[string, object, string]>([
		['cycle con capa ajena', rule({ cycle: ['a', 'z'] }), 'unknown_layer /rules/0/do/0/cycle/1'],
		['cycle repetida', rule({ cycle: ['a', 'a'] }), 'duplicate_id /rules/0/do/0/cycle/1'],
		['cycle de una', rule({ cycle: ['a'] }), 'bad_value /rules/0/do/0/cycle'],
		['then vacío', rule({ if: '1', then: [] }), 'bad_range /rules/0/do/0/then'],
		['then sin if', rule({ then: [{ toggle: 'a' }] }), 'missing /rules/0/do/0/if'],
		['else sin then', rule({ if: '1', else: [] }), 'unknown_type /rules/0/do/0'],
		[
			'cinco niveles',
			rule({ if: '1', then: [{ if: '1', then: [{ if: '1', then: [{ if: '1', then: [{ toggle: 'a' }] }] }] }] }),
			'limit /rules/0/do/0/then/0/then/0/then/0',
		],
		[
			'after dentro de after por un if',
			rule({ after: 1, id: 'a', do: [{ if: '1', then: [{ after: 1, id: 'b', do: [] }] }] }),
			'bad_value /rules/0/do/0/do/0/then/0',
		],
		['función inexistente', rule({ call: 'f' }), 'bad_value /rules/0/do/0/call'],
		['recursión', { functions: { f: [{ call: 'g' }], g: [{ call: 'f' }] } }, 'bad_value /functions/g'],
		['lista inexistente', rule({ put: 'l', i: 0, v: 0 }), 'bad_value /rules/0/do/0/put'],
		['at() de lista inexistente', rule({ set: { n: "=at('l',0)" } }), 'bad_value /rules/0/do/0/set/n'],
		['lista y variable', { vars: { l: 0 }, lists: { l: [0] } }, 'duplicate_id /lists/l'],
		['def y variable creada', { defs: { d: '1' }, ...rule({ set: { d: 1 } }) }, 'duplicate_id /defs/d'],
		['def y lista', { lists: { d: [0] }, defs: { d: '1' } }, 'duplicate_id /defs/d'],
		['def con =', { defs: { d: '=1' } }, 'bad_value /defs/d'],
		['def en ciclo', { defs: { d: 'd+1' } }, 'bad_value /defs/d'],
		['lista de 129', { lists: { l: Array(129).fill(0) } }, 'limit /lists/l'],
		['9 listas', { lists: Object.fromEntries([...'abcdefghi'].map((n) => [n, [0]])) }, 'limit /lists'],
		[
			'513 acciones escritas',
			{ functions: Object.fromEntries([...'abcdefghijklmnop'].map((n) => [n, Array(33 - 0).fill({ toggle: 'v' })])) },
			'limit /functions/a',
		],
		[
			'512 escritas y una más',
			{
				functions: Object.fromEntries([...'abcdefghijklmnop'].map((n) => [n, Array(32).fill({ toggle: 'v' })])),
				...rule({ toggle: 'v' }),
			},
			'limit /rules',
		],
		[
			'for literal que pasa de 1024',
			rule({ for: 'i', from: 0, to: 255, do: Array(4).fill({ toggle: 'v' }) }),
			'limit /rules',
		],
		['ui con botón raro', { ui: { buttons: { btn16: 'x' } } }, 'bad_id /ui/buttons/btn16'],
	])('%s', (_, t, expected) => expect(issue(t)).toBe(expected))

	it('un for con límite calculado no se acota estáticamente', () => {
		expect(issue(rule({ for: 'i', from: 0, to: '=n', do: Array(32).fill({ toggle: 'v' }) }))).toBe('')
	})

	it('usesExt y unsupported_by_device', () => {
		const uses = (t: object) => usesExt(tpl({ layers: [layer('a'), layer('b')], ...t }))
		expect(uses({ ui: { title: 'x' }, ...rule({ toggle: 'v' }) })).toBe(false)
		for (const t of [
			{ lists: { l: [0] } },
			{ defs: { d: '1' } },
			{ functions: { f: [] } },
			{ rules: [{ on: 'frame', do: [] }] },
			rule({ cycle: ['a', 'b'] }),
			rule({ seed: 1 }),
			rule({ if: '1', then: [{ toggle: 'v' }] }),
			rule({ set: { v: '=noise(1)' } }),
			rule({ set: { v: '=$uid' } }),
			{ layers: [{ id: 'a', items: [{ type: 'text', text: '{rand(1,2)}' }] }] },
			rule(...Array(17).fill({ toggle: 'v' })),
			{ rules: Array(9).fill({ on: 'change', var: 'w', do: Array(16).fill({ toggle: 'v' }) }) },
		])
			expect(uses(t), JSON.stringify(t).slice(0, 80)).toBe(true)
		const caps = { items: ['rect', 'sprite', 'text', 'circle'] }
		const codes = (t: unknown, c: object) => {
			const r = validateTemplate(t, { caps: c })
			return r.ok ? [] : r.issues.map((i) => i.code)
		}
		expect(codes(capas, caps)).toEqual(['unsupported_by_device'])
		expect(codes(capas, { ...caps, ext: 1 })).toEqual([])
		expect(validateTemplate(capas).ok).toBe(true)
	})

	it('stripUi quita ui y el tope de la pantalla se mide sin ella', () => {
		expect(stripUi(flappy as unknown as TemplateV2)).not.toHaveProperty('ui')
		const t = { id: 't', layers: [], ui: { title: 'x'.repeat(500) } }
		expect(validateTemplate(t, { limits: { tpl: 100 } }).ok).toBe(true)
	})

	it('vars y mensajes', () => {
		expect(validateVars({ l: [1, 2] }, { lists: ['l'] })).toMatchObject({ ok: true })
		expect(validateVars({ l: null }, { lists: ['l'] })).toMatchObject({ ok: true })
		for (const bad of [{ l: 1 }, { n: [1] }, { l: ['a'] }]) expect(validateVars(bad, { lists: ['l'] }).ok).toBe(false)
		expect(ServerMessage.safeParse({ type: 'vars', mode: 'set', v: { l: [1] } }).success).toBe(true)
		expect(ClientMessage.safeParse({ type: 'event', id: 1, name: 'x', data: { l: [1] }, uptime: 0 }).success).toBe(
			false,
		)
		expect(TemplateSchema.safeParse({ id: 't', layers: [], vars: { l: [1] } }).success).toBe(false)
		expect(CmdMessage.safeParse({ type: 'cmd', op: 'state' }).success).toBe(true)
	})
})

describe('ejemplos 2.1', () => {
	it('flappy: se juega con el botón, puntúa, choca y reinicia', () => {
		const t = flappy as unknown as TemplateV2
		expect(validateTemplate(t)).toMatchObject({ ok: true, stats: { timeDependent: true } })
		const e = createEngine(t, { deviceId: 'md-000000000001' })
		const press = () => {
			e.button(0, 'down')
			e.button(0, 'up')
		}
		e.advance(50)
		expect(e.vars()).toMatchObject({ estado: 0, y: 70 })
		press()
		// piloto automático: salta cuando cae por debajo del centro del hueco del siguiente tubo
		for (let i = 0; i < 400 && (e.vars().puntos as number) < 3; i++) {
			const { tx, th } = e.lists()
			const next = [0, 1, 2].filter((p) => tx![p]! + 30 >= 40).sort((a, b) => tx![a]! - tx![b]!)[0]!
			if ((e.vars().y as number) > th![next]! + 40 && (e.vars().vy as number) > 0) press()
			e.advance(50)
		}
		expect(e.vars()).toMatchObject({ estado: 1, puntos: 3, record: 3 })
		for (let i = 0; i < 100; i++) e.advance(50) // sin tocar, se cae
		expect(e.vars().estado).toBe(2)
		expect(e.persisted()).toEqual({ record: 3 })
		expect(e.takeSends()).toEqual([{ name: 'record', data: { puntos: 3, record: 3 } }])
		press()
		expect(e.vars()).toMatchObject({ estado: 0, puntos: 0, record: 3, y: 70 })
		expect(e.lists().tx).toEqual([180, 310, 440])
		expect(e.errors).toBe(0)
		e.render()
		expect(renderPreview(t, { t: 100 }).w).toBe(320)
	})

	it('capas: cada pulsación deja ver la anterior y la larga deshace', () => {
		const e = createEngine(capas as unknown as TemplateV2)
		const corner = () => e.render().pixels[0]
		const press = (ms: number) => {
			e.button(0, 'down')
			e.advance(ms)
			e.button(0, 'up')
		}
		const seen = [corner()]
		for (let i = 0; i < 3; i++) {
			press(50)
			seen.push(corner())
		}
		expect(new Set(seen.slice(0, 3)).size).toBe(3)
		expect(seen[3]).toBe(seen[0])
		press(50)
		press(800)
		expect([corner(), e.order().at(-1), e.errors]).toEqual([seen[0], 'pie', 0])
	})
})
