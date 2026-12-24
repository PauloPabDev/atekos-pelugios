import { describe, expect, it } from 'vitest'
import { assetHash } from './canon'
import { FUNCTION_NAMES, compileExpr, compileText, createScope, evalExpr, evalText } from './expr'
import {
	AckMessage,
	ClientMessage,
	FragMessage,
	ISSUE_CODES,
	ServerMessage,
	type AssetMessage,
	type Issue,
	type IssueCode,
} from './schemas'
import { validateTemplate, validateVars, verifyAsset, type ValidateOptions } from './validate'
import bici from './__vectors__/examples/bici.json'
import mensaje from './__vectors__/examples/mensaje.json'
import ventas from './__vectors__/examples/ventas.json'

const rect = { type: 'rect', x: 0, y: 0, w: 10, h: 10, fill: '#fff' }
const tpl = (items: object[], extra: object = {}) => ({ id: 't', layers: [{ id: 'a', items }], ...extra })
const rule = (action: object) => tpl([], { rules: [{ on: 'start', do: [action] }] })
const issuesOf = (json: unknown, opts?: ValidateOptions): Issue[] => {
	const r = validateTemplate(json, opts)
	return r.ok ? [] : r.issues
}
const first = (json: unknown, opts?: ValidateOptions) => {
	const [i] = issuesOf(json, opts)
	return i && `${i.code} ${i.path}`
}

describe('ejemplos del contrato', () => {
	it.each([ventas, bici, mensaje])('$id valida sin errores', (example) => {
		const r = validateTemplate(example)
		expect(r).toMatchObject({ ok: true })
		if (r.ok) expect(r.stats.nodes).toBeGreaterThan(0)
	})

	it('calcula las estadísticas', () => {
		const r = validateTemplate(ventas)
		if (!r.ok) throw new Error('inválida')
		expect(r.stats.timeDependent).toBe(true) // wave()
		expect(r.stats.dynamicVars).toBe(true) // var()
		expect(r.stats.variables).toContain('celebra')
		const still = validateTemplate(tpl([rect]))
		expect(still).toMatchObject({ ok: true, stats: { timeDependent: false, area: 100, elements: 1, nodes: 0 } })
	})
})

describe('un caso por código de §14', () => {
	const covered = new Set<IssueCode>()
	const check = (code: IssueCode, path: string, json: unknown, opts?: ValidateOptions) => {
		covered.add(code)
		expect(first(json, opts)).toBe(`${code} ${path}`)
		for (const i of issuesOf(json, opts)) expect(i.message && i.hint).toBeTruthy()
	}
	const x = '/layers/0/items/0/x'

	it('expr_syntax', () => check('expr_syntax', x, tpl([{ ...rect, x: '=(ventas*2' }])))
	it('expr_unknown_fn', () => check('expr_unknown_fn', x, tpl([{ ...rect, x: '=foo(1)' }])))
	it('expr_too_long', () => check('expr_too_long', x, tpl([{ ...rect, x: `=${'1+'.repeat(150)}1` }])))
	it('unknown_type', () => check('unknown_type', '/layers/0/items/0/type', tpl([{ type: 'star' }])))
	it('bad_value', () => check('bad_value', '/layers/0/items/0/fill', tpl([{ ...rect, fill: 'red' }])))
	it('bad_range', () => check('bad_range', '/layers/0/items/0/alpha', tpl([{ ...rect, alpha: 2 }])))
	it('bad_id', () => check('bad_id', '/layers/0/id', { id: 't', layers: [{ id: '../x', items: [] }] }))
	it('missing', () => check('missing', '/layers/0/items/0/w', tpl([{ type: 'rect', h: 1 }])))
	it('duplicate_id', () =>
		check('duplicate_id', '/layers/1/id', {
			id: 't',
			layers: [
				{ id: 'a', items: [] },
				{ id: 'a', items: [] },
			],
		}))
	it('duplicate_key', () =>
		check(
			'duplicate_key',
			'/timelines/l/tracks/0/keys/1',
			tpl([], {
				timelines: {
					l: {
						dur: 10,
						tracks: [
							{
								var: 'v',
								keys: [
									[0, 1],
									[0, 2],
								],
							},
						],
					},
				},
			}),
		))
	it('unknown_layer', () => check('unknown_layer', '/rules/0/do/0/front', rule({ front: 'nope' })))
	it('unknown_asset', () =>
		check('unknown_asset', '/layers/0/items/0/asset', tpl([{ type: 'image', asset: 'logo' }]), { assets: {} }))
	it('unknown_timeline', () => check('unknown_timeline', '/rules/0/do/0/play', rule({ play: 'nope' })))
	it('limit', () =>
		check('limit', '/layers', {
			id: 't',
			layers: Array.from({ length: 17 }, (_, i) => ({ id: `c${i}`, items: [] })),
		}))
	it('budget_exceeded', () =>
		check('budget_exceeded', '/layers', tpl([{ ...rect, x: '=1+1' }]), { limits: { nodes: 2 } }))
	it('unsupported_by_device', () =>
		check('unsupported_by_device', '/layers/0/items/0/type', tpl([{ type: 'text', text: 'a' }]), {
			caps: { items: ['rect'] },
		}))
	it('asset_mismatch', () => {
		covered.add('asset_mismatch')
		const meta = { fmt: 'rgb', z: 'none', w: 1, h: 1, n: 1, data: 'AAA=' } as const
		const asset: AssetMessage = { type: 'asset', id: 'a', ...meta, hash: assetHash(meta) }
		expect(verifyAsset(asset)).toEqual([])
		expect(verifyAsset({ ...asset, hash: '0'.repeat(16) })[0]?.code).toBe('asset_mismatch')
	})
	it('frag_invalid', () => {
		covered.add('frag_invalid')
		const frag = { type: 'frag', id: 1, seq: 0, count: 2, bytes: 6001, data: 'AAAA' }
		expect(FragMessage.safeParse(frag).success).toBe(true)
		const bad = FragMessage.safeParse({ ...frag, bytes: 6000 })
		expect(bad.error?.issues[0]).toMatchObject({ params: { code: 'frag_invalid' } })
	})
	it('storage_failed (solo lo emite la pantalla)', () => {
		covered.add('storage_failed')
		expect(AckMessage.safeParse({ type: 'ack', of: 'asset', ok: false, reason: 'storage_failed' }).success).toBe(true)
	})
	it('no queda ningún código sin probar', () => expect([...covered].sort()).toEqual([...ISSUE_CODES].sort()))
})

describe('semántica', () => {
	it.each<[string, object, string]>([
		['$i fuera de repeat', tpl([{ ...rect, x: '=$i' }]), 'bad_value /layers/0/items/0/x'],
		['repeat como expresión', tpl([{ ...rect, repeat: '=3' }]), 'bad_value /layers/0/items/0/repeat'],
		['propiedad desconocida', tpl([{ ...rect, colour: '#fff' }]), 'bad_value /layers/0/items/0/colour'],
		['hueco roto', tpl([{ type: 'text', text: 'hola {a+}' }]), 'expr_syntax /layers/0/items/0/text'],
		['color de paleta', tpl([{ type: 'sprite', rows: ['#'], pal: { '#': 'x' } }]), 'bad_value /layers/0/items/0/pal'],
		[
			'lw de poly',
			tpl([
				{
					type: 'poly',
					pts: [
						[0, 0],
						[1, 1],
					],
					lw: 9,
				},
			]),
			'bad_range /layers/0/items/0/lw',
		],
		['arc con r y rx', tpl([{ type: 'arc', r: 1, rx: 1, start: 0, end: 9 }]), 'bad_value /layers/0/items/0'],
		['arc sin ry', tpl([{ type: 'arc', rx: 1, start: 0, end: 9 }]), 'missing /layers/0/items/0/ry'],
		['path con comando A', tpl([{ type: 'path', d: 'M0 0 A 1 1' }]), 'bad_value /layers/0/items/0/d'],
		['path de 65 comandos', tpl([{ type: 'path', d: `M0 0${' L1 1'.repeat(64)}` }]), 'limit /layers/0/items/0/d'],
		['dur 0', tpl([], { timelines: { l: { dur: 0, tracks: [] } } }), 'bad_range /timelines/l/dur'],
		[
			'claves hacia atrás',
			tpl([], {
				timelines: {
					l: {
						dur: 9,
						tracks: [
							{
								var: 'v',
								keys: [
									[5, 0],
									[1, 0],
								],
							},
						],
					},
				},
			}),
			'bad_range /timelines/l/tracks/0/keys/1',
		],
		['tl() inexistente', tpl([{ ...rect, x: "=tl('no')" }]), 'unknown_timeline /layers/0/items/0/x'],
		['every sin ms', tpl([], { rules: [{ on: 'every', do: [] }] }), 'missing /rules/0/ms'],
		['ms en start', tpl([], { rules: [{ on: 'start', ms: 100, do: [] }] }), 'bad_value /rules/0/ms'],
		['after anidado', rule({ after: 1, id: 'a', do: [{ after: 1, id: 'b', do: [] }] }), 'bad_value /rules/0/do/0/do/0'],
		['dos verbos', rule({ play: 'a', stop: 'a' }), 'bad_value /rules/0/do/0'],
		['acción desconocida', rule({ explode: 1 }), 'unknown_type /rules/0/do/0'],
		[
			'error dentro de after',
			rule({ after: 1, id: 'a', do: [{ inc: 'n', by: '=+' }] }),
			'expr_syntax /rules/0/do/0/do/0/by',
		],
		['33 acciones', tpl([], { rules: [{ on: 'start', do: Array(33).fill({ toggle: 'a' }) }] }), 'limit /rules/0/do'],
		['área', tpl([{ type: 'rect', w: '=$w', h: '=$h', repeat: 9 }]), 'limit /layers'],
		['elementos', tpl(Array(5).fill({ ...rect, repeat: 64 })), 'limit /layers'],
		[
			'acciones por tick',
			tpl([], { rules: Array(17).fill({ on: 'change', var: 'a', do: Array(16).fill({ toggle: 'b' }) }) }),
			'limit /rules',
		],
	])('%s', (_, json, expected) => expect(first(json)).toBe(expected))

	it('acepta literales «==», condiciones sin «=» y tap reservado', () => {
		const rules = [
			{ on: 'tap', in: { x: 0, y: 0, w: 1, h: 1 }, do: [{ set: { s: '==literal' }, if: 'a == 1' }] },
			{ on: 'when', cond: '=a>0', do: [{ send: 'ping', data: { n: '=a' } }] },
		]
		expect(issuesOf(tpl([], { rules }))).toEqual([])
	})

	it('usa las medidas del asset y sus límites', () => {
		const json = tpl([{ type: 'image', asset: 'foto' }])
		expect(validateTemplate(json, { assets: { foto: { w: 20, h: 10 } } })).toMatchObject({ stats: { area: 200 } })
		const huge = { assets: { foto: { w: 1, h: 1, bytes: 2_000_000 } } }
		expect(first(json, huge)).toBe('limit /layers')
	})

	it('validateVars', () => {
		expect(validateVars({ a: 1, b: null, c: 'x' })).toMatchObject({ ok: true })
		const bad = (v: unknown) => {
			const r = validateVars(v)
			return r.ok ? '' : `${r.issues[0]!.code} ${r.issues[0]!.path}`
		}
		expect(bad({ 'A/b': 1 })).toBe('bad_id /A~1b')
		expect(bad({ a: [1] })).toBe('bad_value /a')
		expect(bad({ a: 'x'.repeat(201) })).toBe('limit /a')
		expect(bad(Object.fromEntries(Array.from({ length: 129 }, (_, i) => [`v${i}`, 1])))).toBe('limit ')
		expect(bad(Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`v${i}`, 'x'.repeat(200)])))).toBe('limit ')
		expect(bad([1])).toBe('bad_value ')
	})

	it('mensajes', () => {
		const hello = {
			type: 'hello',
			protocol: 2,
			deviceId: 'md-0123456789ab',
			boot: 4294967295,
			fw: '2.0.0',
			display: { w: 172, h: 320, rot: 0, fps: 30, buttons: 1, touch: false },
			caps: { items: ['rect'], fonts: ['sans'], fmts: ['idx'] },
			limits: { tpl: 65536, msg: 65536, assets: 1048576, vars: 128, nodes: 4096, keys: 512 },
			have: { tpl: null, assets: {} },
		}
		expect(ClientMessage.safeParse(hello).success).toBe(true)
		expect(ClientMessage.safeParse({ type: 'event', id: 1, name: 'ping', uptime: 5 }).success).toBe(true)
		expect(ServerMessage.safeParse({ type: 'template', rev: '0'.repeat(16), template: ventas }).success).toBe(true)
		expect(ServerMessage.safeParse({ type: 'vars', mode: 'set', v: { a: 1 } }).success).toBe(true)
		expect(ServerMessage.safeParse({ type: 'cmd', op: 'tz', offset: -21600 }).success).toBe(true)
		expect(ServerMessage.safeParse({ type: 'cmd', op: 'brightness' }).success).toBe(false)
	})
})

describe('entradas hostiles', () => {
	it('expresión de 10 000 caracteres y anidamiento profundo', () => {
		for (const src of ['1+'.repeat(5000) + '1', '('.repeat(1000) + '1' + ')'.repeat(1000)])
			expect(compileExpr(src)).toMatchObject({ ok: false, error: { code: 'expr_too_long' } })
		expect(compileExpr('!'.repeat(150) + '1')).toMatchObject({ error: { code: 'expr_too_long' } })
		// profundidad ≤32 (A.8 / §8.2): 32 operandos encadenados entran, 33 no
		expect(compileExpr('1' + '+1'.repeat(31))).toMatchObject({ ok: true, depth: 32 })
		expect(compileExpr('1' + '+1'.repeat(32))).toMatchObject({ error: { code: 'expr_too_long' } })
	})

	it('anidamiento sintáctico ≤48, paréntesis incluidos', () => {
		const wrap = (n: number, open: string, close: string) => `=${open.repeat(n)}1${close.repeat(n)}`
		expect(compileExpr(wrap(48, '(', ')')).ok).toBe(true)
		expect(first(tpl([{ ...rect, x: wrap(49, '(', ')') }]))).toBe('expr_too_long /layers/0/items/0/x')
		// llamadas, unarios y condicionales también cuentan
		for (const inner of ['abs(1)', '-1', '1?2:3'])
			expect(compileExpr(`=${'('.repeat(48)}${inner}${')'.repeat(48)}`)).toMatchObject({
				error: { code: 'expr_too_long' },
			})
	})

	it('text y d literales ≤2048 bytes', () => {
		const text = (s: string) => first(tpl([{ type: 'text', text: s }]))
		expect(text('é'.repeat(1024))).toBeUndefined()
		expect(text(`${'é'.repeat(1024)}a`)).toBe('limit /layers/0/items/0/text')
		const d = `M0 0${' '.repeat(2045)}`
		expect(first(tpl([{ type: 'path', d: d.slice(0, 2048) }]))).toBeUndefined()
		expect(issuesOf(tpl([{ type: 'path', d }])).map((i) => i.code)).toEqual(['limit'])
	})

	it('dash [0,0] no es válido', () => {
		const line = { type: 'line', x1: 0, y1: 0, x2: 9, y2: 0 }
		expect(first(tpl([{ ...line, dash: [0, 0] }]))).toBe('bad_value /layers/0/items/0/dash')
		expect(first(tpl([{ ...line, dash: [0, 1] }]))).toBeUndefined()
	})

	it('ack admite reason bad_id', () =>
		expect(AckMessage.safeParse({ type: 'ack', of: 'template', ok: false, reason: 'bad_id' }).success).toBe(true))

	it('JSON anidado 1000 niveles', () => {
		let deep: unknown = 1
		for (let i = 0; i < 1000; i++) deep = [deep]
		expect(first(deep)).toMatch(/^bad_value/)
		expect(validateVars({ a: deep }).ok).toBe(false)
	})

	it('repeat 64 con expresiones grandes supera los nodos', () => {
		const x = `=${'$i+'.repeat(7)}$i`
		const items = Array(3).fill({ ...rect, x, y: x, w: x, h: x, repeat: 64 })
		expect(issuesOf(tpl(items)).some((i) => i.message.startsWith('Nodos'))).toBe(true)
	})

	it('ids con ../ y __proto__', () => {
		expect(first(tpl([{ type: 'image', asset: '../../etc' }]))).toBe('bad_id /layers/0/items/0/asset')
		expect(first(rule({ set: { __x: 1, 'a.b': 1 } }))).toBe('bad_id /rules/0/do/0/set/a.b')
		for (const json of ['{"__proto__": 1}', '{"id":"t","layers":[],"vars":{"__proto__":1}}']) {
			expect(issuesOf(JSON.parse(json))[0]?.code).toBe('bad_id')
			expect(validateVars(JSON.parse(json)).ok).toBe(false)
		}
		expect(issuesOf({ id: 't', layers: [{ id: 'constructor', items: [] }] })).toEqual([])
		expect(first(rule({ play: 'constructor' }))).toBe('unknown_timeline /rules/0/do/0/play')
		expect(first(tpl([{ type: 'image', asset: 'constructor' }]), { assets: {} })).toMatch(/^unknown_asset/)
	})

	it('plantilla de más de 64 KB', () => {
		const items = Array(2000).fill(rect)
		expect(first(tpl(items))).toBe('limit ')
	})
})

// Generador determinista (mulberry32) para que un fallo se pueda repetir
function random(seed: number) {
	return () => {
		let t = (seed += 0x6d2b79f5)
		t = Math.imul(t ^ (t >>> 15), t | 1)
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

describe('propiedades', () => {
	const rnd = random(1)
	const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)]!
	const atoms = ['1', '0', '99999999999999999999', "'a'", "'12'", "''", 'true', 'null', 'x', 's', '$t', '$i', '$w']
	const ops = ['+', '-', '*', '/', '%', '<', '<=', '>', '>=', '==', '!=', '&&', '||']
	const expr = (depth: number): string => {
		const r = rnd()
		if (depth > 4 || r < 0.35) return pick(atoms)
		if (r < 0.6) return `${expr(depth + 1)}${pick(ops)}${expr(depth + 1)}`
		if (r < 0.7) return `${pick(['!', '-'])}(${expr(depth + 1)})`
		if (r < 0.75) return `${expr(depth + 1)}?${expr(depth + 1)}:${expr(depth + 1)}`
		const args = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => expr(depth + 1))
		return `${pick(FUNCTION_NAMES)}(${args.join(',')})`
	}
	const scope = () =>
		createScope({
			vars: { x: -7.5, s: 'ñ'.repeat(150) },
			builtins: { $t: 12345, $i: 3 },
			tl: () => NaN,
		})

	it('evaluar nunca lanza y siempre da un valor válido', () => {
		let compiled = 0
		for (let i = 0; i < 20_000; i++) {
			const r = compileExpr(expr(0))
			if (!r.ok) continue
			compiled++
			const v = evalExpr(r.expr, scope())
			if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true)
			if (typeof v === 'string') expect(new TextEncoder().encode(v).length).toBeLessThanOrEqual(200)
		}
		expect(compiled).toBeGreaterThan(5000)
	})

	it('ni siquiera con un scope defectuoso', () => {
		const r = compileExpr('x+1')
		if (!r.ok) throw new Error()
		const broken = {
			getVar: () => {
				throw new Error('roto')
			},
			builtin: () => 0,
			errors: 0,
		}
		expect(evalExpr(r.expr, broken)).toBeNull()
		expect(broken.errors).toBe(1)
	})

	it('compilar basura nunca lanza', () => {
		const chars = [...'()\'{}$?:!&|=<>+-*/%, .0123abcxyz_AÑ😀\\\n"#']
		for (let i = 0; i < 5000; i++) {
			const src = Array.from({ length: Math.floor(rnd() * 60) }, () => pick(chars)).join('')
			compileExpr(src)
			const t = compileText(src)
			if (t.ok) evalText(t.text, scope())
		}
	})

	it('validar plantillas mutadas nunca lanza', () => {
		const junk = [null, true, -1, 1e9, 3.5, '', '=', '==', '=1/0', '{', '../', [], {}, [[0, 0]], 'constructor', '#fff']
		const mutate = (v: unknown): unknown => {
			if (rnd() < 0.03) return pick(junk)
			if (Array.isArray(v)) return v.map(mutate)
			if (typeof v !== 'object' || v === null) return v
			const entries = Object.entries(v).filter(() => rnd() > 0.02)
			return Object.fromEntries(entries.map(([k, child]) => [k, mutate(child)]))
		}
		for (let i = 0; i < 1500; i++) validateTemplate(mutate(pick<unknown>([ventas, bici, mensaje])), { assets: {} })
	})
})

it('un texto que pasa del tope se rechaza sin evaluarlo (no bloquea el event loop)', () => {
	const text = '{upper(pad(1,200))}'.repeat(3300)
	const started = performance.now()
	expect(first(tpl([{ type: 'text', text, repeat: 64 }]))).toBe('limit /layers/0/items/0/text')
	expect(performance.now() - started).toBeLessThan(500)
})

describe('ui.frase', () => {
	const con = (frase: string) =>
		validateTemplate(tpl([], { vars: { total: 1 }, lists: { horas: [1, 2] }, ui: { frase } }))

	it('nombra variables y listas de la plantilla', () => {
		expect(con('Hoy van {total} a las {horas}.').ok).toBe(true)
	})

	it('nombrar otra cosa es un error que dice cuál', () => {
		const r = con('Hoy van {ventas}.')
		expect(r.ok).toBe(false)
		expect(JSON.stringify(r)).toContain('ventas')
	})
})
