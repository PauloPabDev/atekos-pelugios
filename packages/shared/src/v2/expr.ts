// Expresiones de MDP2 (CONTRATO §8 y A.4–A.6). TS puro: da lo mismo en el navegador, en Node y en el firmware,
// así que el ORDEN de las operaciones en coma flotante importa: no reordenar fórmulas.

export type Value = number | string | boolean | null

export const TEXT_MAX_BYTES = 200
export const EXPR_MAX_CHARS = 200
export const EXPR_MAX_NODES = 128
export const EXPR_MAX_DEPTH = 32
export const EXPR_MAX_NEST = 48 // anidamiento sintáctico, paréntesis incluidos (A.9)

// ---------- Texto y coerciones ----------

const cpBytes = (c: number) => (c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4)

export function utf8Length(s: string): number {
	let n = 0
	for (const ch of s) n += cpBytes(ch.codePointAt(0)!)
	return n
}

// Recorta en frontera de punto de código
export function truncateUtf8(s: string, max = TEXT_MAX_BYTES): string {
	if (s.length * 3 <= max) return s
	let n = 0
	let i = 0
	for (const ch of s) {
		n += cpBytes(ch.codePointAt(0)!)
		if (n > max) return s.slice(0, i)
		i += ch.length
	}
	return s
}

const NUMERIC = /^-?\d+(\.\d+)?$/
const finite = (x: number) => (Number.isFinite(x) && x !== 0 ? x : 0) // también normaliza -0
const round = (x: number) => Math.floor(x + 0.5)
const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi)

// «Legible como número» (A.6)
const isNumeric = (v: Value) =>
	typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && NUMERIC.test(v))

export function toNumber(v: Value): number {
	if (typeof v === 'number') return finite(v)
	if (typeof v === 'boolean') return v ? 1 : 0
	return typeof v === 'string' && NUMERIC.test(v) ? finite(Number(v)) : 0
}

// A.5: sin printf ni toFixed
export function formatNumber(x: number): string {
	if (!Number.isFinite(x)) return '0'
	const s = round(Math.min(Math.abs(x), 9e9) * 1e6) // ≤ 9e15: entero exacto en un double
	const r = s % 1_000_000
	const frac = String(r).padStart(6, '0').replace(/0+$/, '')
	return `${x < 0 && s !== 0 ? '-' : ''}${(s - r) / 1_000_000}${frac && `.${frac}`}`
}

export function toText(v: Value): string {
	if (v === null) return ''
	if (typeof v === 'number') return formatNumber(v)
	return typeof v === 'string' ? truncateUtf8(v) : String(v)
}

export const truthy = (v: Value) => !(v === false || v === 0 || v === null || v === '' || v === '0' || v === 'false')

// A.1: entero geométrico
export const toInt = (v: number) => (Number.isNaN(v) ? 0 : clamp(round(v), -4096, 4095))

export type Rgba = [number, number, number, number]
const HEX_COLOR = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

// null si no es #RGB, #RRGGBB o #RRGGBBAA («none» tampoco es un color)
export function parseColor(s: string): Rgba | null {
	let h = HEX_COLOR.exec(s)?.[1]
	if (!h) return null
	if (h.length === 3) h = [...h].map((c) => c + c).join('')
	const at = (i: number) => parseInt(h.slice(i, i + 2), 16)
	return [at(0), at(2), at(4), h.length === 8 ? at(6) : 255]
}

const hex2 = (n: number) => n.toString(16).padStart(2, '0')

// ---------- Contexto de evaluación ----------

export interface Scope {
	getVar(name: string): Value | undefined
	// nombre con `$` incluido: '$w', '$b0'…
	builtin(name: string): Value | undefined
	tl?(name: string): number
	playing?(name: string): boolean
	// lista declarada (§18.6), para at() y size()
	list?(name: string): readonly number[] | undefined
	// aleatorio uniforme en [0,1) para rnd() y rand(); por defecto Math.random
	rnd?(): number
	// errores de ejecución acumulados (§8.1)
	errors: number
}

export interface ScopeInit {
	vars?: Readonly<Record<string, Value>> | ReadonlyMap<string, Value>
	builtins?: Readonly<Record<string, Value>>
	tl?: (name: string) => number
	playing?: (name: string) => boolean
	lists?: Readonly<Record<string, readonly number[]>>
	rnd?: () => number
}

export const BUILTINS = [
	...['$w', '$h', '$t', '$tick', '$i', '$now', '$hh', '$mm', '$ss', '$dow', '$day', '$mon', '$year', '$online'],
	...['$id', '$uid', '$brightness'],
	...Array.from({ length: 16 }, (_, i) => `$b${i}`),
]
const BUILTIN_SET = new Set(BUILTINS)
// §15 no nombra $dow, pero cambia con el reloj igual que $day
const TIME_BUILTINS = new Set(['$t', '$tick', '$now', '$hh', '$mm', '$ss', '$dow', '$day', '$mon', '$year'])
const TIME_FUNCTIONS = new Set(['loop', 'tri', 'wave', 'tl', 'playing', 'rnd', 'rand'])
// §18: lo que una pantalla 2.0 no sabe evaluar
const EXT_NAMES = new Set(['rand', 'noise', 'hit', 'dist', 'at', 'size', '$id', '$uid'])
const DEF_MAX_DEPTH = 8

export type Defs = Readonly<Record<string, string>>

const defaultBuiltin = (name: string): Value =>
	name === '$w'
		? 172
		: name === '$h'
			? 320
			: name === '$id'
				? ''
				: name === '$online' || /^\$b\d/.test(name)
					? false
					: 0

export function createScope(init: ScopeInit = {}): Scope {
	const { vars = {}, builtins = {}, tl, playing, lists, rnd } = init
	const scope: Scope = {
		getVar: (name) =>
			vars instanceof Map
				? vars.get(name)
				: Object.hasOwn(vars, name)
					? (vars as Record<string, Value>)[name]
					: undefined,
		builtin: (name) => (Object.hasOwn(builtins, name) ? builtins[name] : defaultBuiltin(name)),
		errors: 0,
	}
	if (tl) scope.tl = tl
	if (playing) scope.playing = playing
	if (lists) scope.list = (name) => (Object.hasOwn(lists, name) ? lists[name] : undefined)
	if (rnd) scope.rnd = rnd
	return scope
}

// Cualquier cosa que llegue de fuera se convierte en un valor válido
const sanitize = (v: unknown): Value =>
	typeof v === 'string' ? truncateUtf8(v) : typeof v === 'number' ? finite(v) : typeof v === 'boolean' ? v : null

// ---------- Árbol ----------

type BinaryOp = '||' | '&&' | '==' | '!=' | '<' | '<=' | '>' | '>=' | '+' | '-' | '*' | '/' | '%'

export type Node =
	| { k: 'lit'; v: Value }
	| { k: 'var'; name: string }
	| { k: 'builtin'; name: string }
	| { k: 'not' | 'neg'; a: Node }
	| { k: 'bin'; op: BinaryOp; a: Node; b: Node }
	| { k: 'cond'; c: Node; a: Node; b: Node }
	| { k: 'call'; fn: string; args: Node[] }

export interface CompiledExpr {
	src: string
	ast: Node
}

// ---------- Funciones (A.4) ----------

// Tabla de senos en grados; el firmware debe usar exactamente la misma
export const SIN_TABLE: readonly number[] = Array.from(
	{ length: 361 },
	(_, i) => round(Math.sin((i * Math.PI) / 180) * 2 ** 30) / 2 ** 30,
)

function sin(deg: number): number {
	let m = deg % 360
	if (m < 0) m += 360
	if (!(m < 360)) m = 0
	const i = Math.floor(m)
	return SIN_TABLE[i]! + (SIN_TABLE[i + 1]! - SIN_TABLE[i]!) * (m - i)
}
const cos = (deg: number) => sin(deg + 90)

function pow(a: number, b: number): number {
	const e = clamp(round(b), -16, 16)
	let p = 1
	for (let i = 0; i < Math.abs(e); i++) p *= a
	return e >= 0 ? p : p === 0 ? 0 : 1 / p
}

const loop = (ms: number, s: Scope) => (ms <= 0 ? 0 : (toNumber(sanitize(s.builtin('$t'))) % ms) / ms)

function ease(x: number, mode: string): number {
	const t = clamp(x, 0, 1)
	if (mode === 'in') return t * t
	if (mode === 'out') return 1 - (1 - t) * (1 - t)
	if (mode === 'inout') return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t)
	return t
}

// Redondea |n| a `d` decimales con enteros exactos; el límite de 9e9 (el de A.5) evita pasar de 2^53
function fix(n: number, decimals: number): string {
	const d = clamp(round(decimals), 0, 6)
	const p = 10 ** d
	const s = round(Math.min(Math.abs(n), 9e9) * p)
	const r = s % p
	const frac = d ? `.${String(r).padStart(d, '0')}` : ''
	return `${n < 0 && s !== 0 ? '-' : ''}${(s - r) / p}${frac}`
}

function group(n: number, sep: string): string {
	const s = [...sep].slice(0, 3).join('')
	return fix(n, 0).replace(/\d(?=(\d{3})+$)/g, (digit) => digit + s)
}

function sub(s: string, start: number, count: number): string {
	const i = Math.max(round(start), 0)
	return [...s].slice(i, i + Math.max(round(count), 0)).join('')
}

function pad(s: string, width: number, fill: string): string {
	const missing = clamp(round(width), 0, 200) - [...s].length
	const ch = [...fill][0] ?? ' '
	return missing > 0 ? ch.repeat(missing) + s : s
}

function hsv(hue: number, sat: number, val: number): string {
	let h = hue % 360
	if (h < 0) h += 360
	if (!(h < 360)) h = 0
	const v = clamp(val, 0, 1)
	const c = v * clamp(sat, 0, 1)
	const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
	const m = v - c
	const rgb = [
		[c, x, 0],
		[x, c, 0],
		[0, c, x],
		[0, x, c],
		[x, 0, c],
		[c, 0, x],
	][Math.floor(h / 60)]!
	return `#${rgb.map((q) => hex2(clamp(round(255 * (q + m)), 0, 255))).join('')}`
}

function mix(c1: string, c2: string, t: number): string {
	const a = parseColor(c1) ?? [0, 0, 0, 255] // color inválido = negro (§5)
	const b = parseColor(c2) ?? [0, 0, 0, 255]
	const k = clamp(t, 0, 1)
	const out = a.map((x, i) => hex2(round(x + (b[i]! - x) * k)))
	return `#${out.slice(0, a[3] < 255 || b[3] < 255 ? 4 : 3).join('')}`
}

const random = (s: Scope) => s.rnd?.() ?? Math.random()

// entero uniforme en [a, b], los dos incluidos (§18.7)
function rand(a: number, b: number, s: Scope): number {
	const [lo, hi] = [round(a), round(b)].sort((x, y) => x - y) as [number, number]
	return lo + Math.floor(random(s) * (hi - lo + 1))
}

// pseudoaleatorio fijo para (x, s), en 32 bits sin signo (§18.7)
function noise(x: number, seed: number): number {
	let h = (Math.imul(round(x), 0x27d4eb2d) + Math.imul(round(seed), 0x165667b1)) >>> 0
	h = (h ^ (h >>> 15)) >>> 0
	h = Math.imul(h, 0x2c1b3c6d) >>> 0
	h = (h ^ (h >>> 12)) >>> 0
	h = Math.imul(h, 0x297a2d39) >>> 0
	h = (h ^ (h >>> 15)) >>> 0
	return h / 2 ** 32
}

type Impl = (a: Value[], s: Scope) => Value
const num =
	(f: (...n: number[]) => number): Impl =>
	(a) =>
		f(...a.map(toNumber))

const hit = (r: number[]) => {
	const [ax, ay, aw, ah, bx, by, bw, bh] = r as [number, number, number, number, number, number, number, number]
	return ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah
}

// [mínimo de argumentos, máximo, implementación]
const FUNCTIONS = new Map<string, [number, number, Impl]>([
	['abs', [1, 1, num((x) => Math.abs(x!))]],
	['min', [2, 8, num(Math.min)]],
	['max', [2, 8, num(Math.max)]],
	['clamp', [3, 3, num((x, lo, hi) => clamp(x!, lo!, hi!))]],
	['floor', [1, 1, num((x) => Math.floor(x!))]],
	['ceil', [1, 1, num((x) => Math.ceil(x!))]],
	['round', [1, 1, num((x) => round(x!))]],
	['int', [1, 1, num((x) => Math.trunc(x!))]],
	['sign', [1, 1, num((x) => Math.sign(x!))]],
	['sqrt', [1, 1, num((x) => (x! < 0 ? 0 : Math.sqrt(x!)))]],
	['pow', [2, 2, num((a, b) => pow(a!, b!))]],
	['sin', [1, 1, num((x) => sin(x!))]],
	['cos', [1, 1, num((x) => cos(x!))]],
	['lerp', [3, 3, num((a, b, t) => a! + (b! - a!) * t!)]],
	['map', [5, 5, num((x, a1, b1, a2, b2) => (a1 === b1 ? a2! : a2! + ((x! - a1!) * (b2! - a2!)) / (b1! - a1!)))]],
	['loop', [1, 1, (a, s) => loop(toNumber(a[0]!), s)]],
	['tri', [1, 1, (a, s) => 1 - Math.abs(2 * loop(toNumber(a[0]!), s) - 1)]],
	['wave', [1, 1, (a, s) => 0.5 - 0.5 * cos(360 * loop(toNumber(a[0]!), s))]],
	['ease', [2, 2, (a) => ease(toNumber(a[0]!), toText(a[1]!))]],
	['tl', [1, 1, (a, s) => toNumber(sanitize(s.tl?.(toText(a[0]!))))]],
	['playing', [1, 1, (a, s) => s.playing?.(toText(a[0]!)) === true]],
	['str', [1, 1, (a) => toText(a[0]!)]],
	['num', [1, 1, (a) => toNumber(a[0]!)]],
	['len', [1, 1, (a) => [...toText(a[0]!)].length]],
	['sub', [3, 3, (a) => sub(toText(a[0]!), toNumber(a[1]!), toNumber(a[2]!))]],
	['upper', [1, 1, (a) => toText(a[0]!).replace(/[a-z]+/g, (m) => m.toUpperCase())]],
	['lower', [1, 1, (a) => toText(a[0]!).replace(/[A-Z]+/g, (m) => m.toLowerCase())]],
	['pad', [2, 3, (a) => pad(toText(a[0]!), toNumber(a[1]!), a.length > 2 ? toText(a[2]!) : ' ')]],
	['fix', [2, 2, (a) => fix(toNumber(a[0]!), toNumber(a[1]!))]],
	['group', [2, 2, (a) => group(toNumber(a[0]!), toText(a[1]!))]],
	['rgb', [3, 3, (a) => `#${a.map((v) => hex2(clamp(round(toNumber(v)), 0, 255))).join('')}`]],
	['hsv', [3, 3, (a) => hsv(toNumber(a[0]!), toNumber(a[1]!), toNumber(a[2]!))]],
	['mix', [3, 3, (a) => mix(toText(a[0]!), toText(a[1]!), toNumber(a[2]!))]],
	['var', [1, 1, (a, s) => sanitize(s.getVar(toText(a[0]!)))]],
	['pick', [2, 13, (a) => a[1 + clamp(round(toNumber(a[0]!)), 0, a.length - 2)]!]],
	// entero en [0, n); 0 si n < 1
	['rnd', [1, 1, (a, s) => Math.floor(random(s) * Math.max(toNumber(a[0]!), 0))]],
	['rand', [2, 2, (a, s) => rand(toNumber(a[0]!), toNumber(a[1]!), s)]],
	['noise', [1, 2, num((x, s = 0) => noise(x!, s))]],
	['hit', [8, 8, (a) => hit(a.map(toNumber))]],
	['dist', [4, 4, num((x1, y1, x2, y2) => Math.sqrt((x2! - x1!) * (x2! - x1!) + (y2! - y1!) * (y2! - y1!)))]],
	['at', [2, 2, (a, s) => s.list?.(toText(a[0]!))?.[round(toNumber(a[1]!))] ?? 0]],
	['size', [1, 1, (a, s) => s.list?.(toText(a[0]!))?.length ?? 0]],
])

export const FUNCTION_NAMES: readonly string[] = [...FUNCTIONS.keys()]

// ---------- Análisis ----------

export interface ExprError {
	code: 'expr_syntax' | 'expr_unknown_fn' | 'expr_too_long' | 'bad_value'
	message: string
	hint: string
	pos: number // índice (UTF-16) dentro del texto recibido
}

interface Analysis {
	// variables leídas; 'all' si usa var()
	deps: Set<string> | 'all'
	builtins: Set<string>
	// nombres literales pasados a tl() y playing()
	timelines: Set<string>
	// nombres pasados a at() y size()
	lists: Set<string>
	timeDep: boolean
	// usa funciones o predefinidas de §18
	ext: boolean
	nodes: number
}

export type CompileResult =
	({ ok: true; expr: CompiledExpr; depth: number } & Analysis) | { ok: false; error: ExprError }

class Fail extends Error {
	constructor(readonly error: ExprError) {
		super(error.message)
	}
}
const fail = (code: ExprError['code'], message: string, pos: number, hint: string): never => {
	throw new Fail({ code, message, pos, hint })
}

interface Token {
	t: 'num' | 'str' | 'id' | 'builtin' | 'op' | 'end'
	v: string
	pos: number
}

const LEXEME =
	/[ \t\r\n]+|(\d+(?:\.\d+)?)|'([^']*)'|(\$[A-Za-z0-9_]*)|([A-Za-z_][A-Za-z0-9_]*)|(<=|>=|==|!=|&&|\|\||[-+*/%<>!?:(),])/y

function lex(src: string): Token[] {
	const tokens: Token[] = []
	let pos = 0
	while (pos < src.length) {
		LEXEME.lastIndex = pos
		const m = LEXEME.exec(src)
		if (!m) {
			const c = src[pos]!
			const hint =
				c === '='
					? 'Para comparar usa =='
					: c === '"' || c === "'"
						? "Los textos van entre comillas simples y se cierran: 'hola'"
						: c === '&' || c === '|'
							? 'Usa && y ||'
							: 'Revisa ese carácter'
			return fail('expr_syntax', `Carácter no válido «${c}»`, pos, hint)
		}
		const [all, n, s, b, id, op] = m
		if (n !== undefined) tokens.push({ t: 'num', v: n, pos })
		else if (s !== undefined) tokens.push({ t: 'str', v: s, pos })
		else if (b !== undefined) tokens.push({ t: 'builtin', v: b, pos })
		else if (id !== undefined) tokens.push({ t: 'id', v: id, pos })
		else if (op !== undefined) tokens.push({ t: 'op', v: op, pos })
		pos += all.length
	}
	tokens.push({ t: 'end', v: '', pos })
	return tokens
}

const BINARY_LEVELS: BinaryOp[][] = [['||'], ['&&'], ['==', '!='], ['<', '<=', '>', '>='], ['+', '-'], ['*', '/', '%']]
const VAR_NAME = /^[a-z_][a-z0-9_]{0,31}$/

const tooLong = (src: string) =>
	src.length > EXPR_MAX_CHARS && (src.length > EXPR_MAX_CHARS * 2 || [...src].length > EXPR_MAX_CHARS)
const failLong = (pos: number): never =>
	fail('expr_too_long', `La expresión supera ${EXPR_MAX_CHARS} caracteres`, pos, 'Divídela o usa variables')

// §18.5: cada nombre de un def se sustituye por su cuerpo entre paréntesis; los límites de §8.2 valen para lo expandido
function expandDefs(src: string, defs: Defs, stack: readonly string[]): Token[] {
	const out: Token[] = []
	let chars = [...src].length
	const walk = (tokens: Token[], chain: readonly string[], at?: number) =>
		tokens.forEach((tk, i) => {
			const next = tokens[i + 1]
			if (tk.t !== 'id' || !Object.hasOwn(defs, tk.v) || (next?.t === 'op' && next.v === '(')) {
				out.push(at === undefined ? tk : { ...tk, pos: at })
				return
			}
			const pos = at ?? tk.pos
			const body = defs[tk.v]!
			if (chain.includes(tk.v))
				fail('bad_value', `El def «${tk.v}» se usa a sí mismo`, pos, 'Rompe el ciclo entre defs')
			if (chain.length >= DEF_MAX_DEPTH)
				fail('expr_too_long', `Los defs anidan más de ${DEF_MAX_DEPTH} niveles`, pos, 'Simplifícalos')
			// cada sustitución deja al menos dos tokens: esto acota el trabajo
			if (out.length > EXPR_MAX_CHARS || tooLong(body)) failLong(pos)
			chars += 2 + [...body].length - tk.v.length
			out.push({ t: 'op', v: '(', pos })
			walk(lex(body).slice(0, -1), [...chain, tk.v], pos)
			out.push({ t: 'op', v: ')', pos })
		})
	walk(lex(src), stack)
	if (chars > EXPR_MAX_CHARS) failLong(0)
	return out
}

function parse(src: string, defs: Defs | undefined, stack: readonly string[]) {
	if (tooLong(src)) failLong(0)
	const tokens = defs ? expandDefs(src, defs, stack) : lex(src)
	let at = 0
	let nodes = 0
	let depth = 0
	const deps = new Set<string>()
	const builtins = new Set<string>()
	const timelines = new Set<string>()
	const lists = new Set<string>()
	let all = false
	let timeDep = false
	let ext = false
	const depths = new WeakMap<Node, number>()

	const peek = () => tokens[at]!
	const next = () => tokens[at++]!
	const isOp = (v: string) => peek().t === 'op' && peek().v === v
	const expect = (v: string, hint: string) => {
		if (!isOp(v)) fail('expr_syntax', `Falta «${v}» cerca de «${src.slice(0, peek().pos + 1)}»`, peek().pos, hint)
		at++
	}

	// cuenta lo que recurre: paréntesis, llamada, unario y las ramas de un condicional (igual que el firmware)
	let nest = 0
	const nested = <T>(parse: () => T): T => {
		if (++nest > EXPR_MAX_NEST)
			fail('expr_too_long', `La expresión anida más de ${EXPR_MAX_NEST} niveles`, peek().pos, 'Simplifícala')
		const out = parse()
		nest--
		return out
	}

	const node = (n: Node, ...children: Node[]): Node => {
		const d = 1 + Math.max(0, ...children.map((c) => depths.get(c)!))
		depths.set(n, d)
		depth = Math.max(depth, d)
		if (++nodes > EXPR_MAX_NODES)
			fail('expr_too_long', `La expresión supera ${EXPR_MAX_NODES} nodos`, peek().pos, 'Simplifícala')
		if (d > EXPR_MAX_DEPTH)
			fail('expr_too_long', `La expresión anida más de ${EXPR_MAX_DEPTH} niveles`, peek().pos, 'Simplifícala')
		return n
	}

	const ternary = (): Node => {
		const c = binary(0)
		if (!isOp('?')) return c
		at++
		const [a, b] = nested(() => {
			const yes = ternary()
			expect(':', 'El condicional es: condición ? si_sí : si_no')
			return [yes, ternary()] as const
		})
		return node({ k: 'cond', c, a, b }, c, a, b)
	}

	const binary = (level: number): Node => {
		const ops = BINARY_LEVELS[level]
		if (!ops) return unary()
		let a = binary(level + 1)
		while (peek().t === 'op' && (ops as string[]).includes(peek().v)) {
			const op = next().v as BinaryOp
			const b = binary(level + 1)
			a = node({ k: 'bin', op, a, b }, a, b)
		}
		return a
	}

	const unary = (): Node => {
		if (isOp('!') || isOp('-')) {
			const k = next().v === '!' ? 'not' : 'neg'
			const a = nested(unary)
			return node({ k, a }, a)
		}
		return primary()
	}

	const primary = (): Node => {
		const tk = next()
		if (tk.t === 'num') return node({ k: 'lit', v: finite(Number(tk.v)) })
		if (tk.t === 'str') return node({ k: 'lit', v: truncateUtf8(tk.v) })
		if (tk.t === 'builtin') {
			if (!BUILTIN_SET.has(tk.v))
				fail(
					'expr_syntax',
					`No existe la predefinida «${tk.v}»`,
					tk.pos,
					`Disponibles: ${BUILTINS.slice(0, 17).join(' ')} $b0…$b15`,
				)
			builtins.add(tk.v)
			ext ||= EXT_NAMES.has(tk.v)
			if (TIME_BUILTINS.has(tk.v)) timeDep = true
			return node({ k: 'builtin', name: tk.v })
		}
		if (tk.t === 'id') {
			if (isOp('(')) return call(tk)
			if (tk.v === 'true' || tk.v === 'false') return node({ k: 'lit', v: tk.v === 'true' })
			if (tk.v === 'null') return node({ k: 'lit', v: null })
			if (!VAR_NAME.test(tk.v))
				fail('expr_syntax', `Nombre de variable no válido «${tk.v}»`, tk.pos, 'Solo a-z, 0-9 y _, hasta 32 caracteres')
			deps.add(tk.v)
			return node({ k: 'var', name: tk.v })
		}
		if (tk.t === 'op' && tk.v === '(') {
			const inner = nested(ternary)
			expect(')', 'Cierra el paréntesis')
			return inner
		}
		return tk.t === 'end'
			? fail('expr_syntax', `Expresión incompleta: «${src}»`, tk.pos, 'Falta un valor al final')
			: fail('expr_syntax', `No se esperaba «${tk.v}»`, tk.pos, 'Ahí va un valor, una variable o una función')
	}

	const call = (name: Token): Node => {
		const def = FUNCTIONS.get(name.v)
		if (!def)
			return fail(
				'expr_unknown_fn',
				`No existe la función «${name.v}»`,
				name.pos,
				`Disponibles: ${FUNCTION_NAMES.join(' ')}`,
			)
		at++ // (
		const args: Node[] = []
		nested(() => {
			if (isOp(')')) return
			args.push(ternary())
			while (isOp(',')) {
				at++
				args.push(ternary())
			}
		})
		expect(')', `Cierra la llamada a ${name.v}(…)`)
		const [lo, hi] = def
		if (args.length < lo || args.length > hi)
			fail(
				'expr_syntax',
				`«${name.v}» admite ${lo === hi ? lo : `de ${lo} a ${hi}`} argumentos y tiene ${args.length}`,
				name.pos,
				'Revisa los argumentos',
			)
		if (name.v === 'var') all = true
		if (TIME_FUNCTIONS.has(name.v)) timeDep = true
		const first = args[0]
		if ((name.v === 'tl' || name.v === 'playing') && first?.k === 'lit') timelines.add(toText(first.v))
		if (name.v === 'at' || name.v === 'size') {
			if (first?.k !== 'lit' || typeof first.v !== 'string')
				return fail(
					'bad_value',
					`El primer argumento de ${name.v}() es el nombre de una lista entre comillas`,
					name.pos,
					`Ejemplo: ${name.v}('tubos'${name.v === 'at' ? ', i' : ''})`,
				)
			lists.add(first.v)
		}
		ext ||= EXT_NAMES.has(name.v)
		return node({ k: 'call', fn: name.v, args }, ...args)
	}

	const ast = ternary()
	if (peek().t !== 'end')
		fail('expr_syntax', `Sobra «${src.slice(peek().pos)}»`, peek().pos, 'Falta un operador o sobra un paréntesis')
	return { ast, depth, nodes, builtins, timelines, lists, timeDep, ext, deps: all ? ('all' as const) : deps }
}

// Compila el cuerpo de una expresión. Sin quitar el `=` (los huecos de texto no lo admiten).
function compileBody(src: string, defs?: Defs, stack: readonly string[] = []): CompileResult {
	try {
		const { ast, ...info } = parse(src, defs, stack)
		return { ok: true, expr: { src, ast }, ...info }
	} catch (e) {
		if (e instanceof Fail) return { ok: false, error: e.error }
		throw e
	}
}

// Admite el `=` inicial de las propiedades; `pos` se refiere al texto recibido.
// `stack`: defs que se están expandiendo (para validar el cuerpo de uno, su propio nombre).
export function compileExpr(src: string, defs?: Defs, stack?: readonly string[]): CompileResult {
	if (!src.startsWith('=')) return compileBody(src, defs, stack)
	const r = compileBody(src.slice(1), defs, stack)
	return r.ok ? r : { ok: false, error: { ...r.error, pos: r.error.pos + 1 } }
}

// §8: en una propiedad, `=…` es expresión y `==…` es el literal `=…`
export const isExpression = (v: unknown): v is string =>
	typeof v === 'string' && v.startsWith('=') && !v.startsWith('==')
export const unescapeLiteral = (s: string) => (s.startsWith('==') ? s.slice(1) : s)

// ---------- Evaluación ----------

function compare(op: '<' | '<=' | '>' | '>=', a: Value, b: Value): boolean {
	let d: number
	if (isNumeric(a) && isNumeric(b)) d = toNumber(a) - toNumber(b)
	else if (a === null || b === null) return false
	else d = compareCodePoints(toText(a), toText(b))
	return op === '<' ? d < 0 : op === '<=' ? d <= 0 : op === '>' ? d > 0 : d >= 0
}

// El orden por puntos de código es el mismo que por bytes UTF-8
export function compareCodePoints(a: string, b: string): number {
	for (let i = 0; i < a.length && i < b.length;) {
		const x = a.codePointAt(i)!
		const y = b.codePointAt(i)!
		if (x !== y) return x - y
		i += x > 0xffff ? 2 : 1
	}
	return a.length - b.length
}

function equals(a: Value, b: Value): boolean {
	if (a === null || b === null) return a === b
	return isNumeric(a) && isNumeric(b) ? toNumber(a) === toNumber(b) : toText(a) === toText(b)
}

function evaluate(n: Node, s: Scope): Value {
	switch (n.k) {
		case 'lit':
			return n.v
		case 'var':
			return sanitize(s.getVar(n.name))
		case 'builtin':
			return sanitize(s.builtin(n.name))
		case 'not':
			return !truthy(evaluate(n.a, s))
		case 'neg':
			return finite(-toNumber(evaluate(n.a, s)))
		case 'cond':
			return evaluate(truthy(evaluate(n.c, s)) ? n.a : n.b, s)
		case 'call': {
			const out = FUNCTIONS.get(n.fn)![2](
				n.args.map((a) => evaluate(a, s)),
				s,
			)
			return typeof out === 'number' ? checked(out, s) : sanitize(out)
		}
		case 'bin': {
			if (n.op === '&&') return truthy(evaluate(n.a, s)) && truthy(evaluate(n.b, s))
			if (n.op === '||') return truthy(evaluate(n.a, s)) || truthy(evaluate(n.b, s))
			const a = evaluate(n.a, s)
			const b = evaluate(n.b, s)
			switch (n.op) {
				case '==':
					return equals(a, b)
				case '!=':
					return !equals(a, b)
				case '<':
				case '<=':
				case '>':
				case '>=':
					return compare(n.op, a, b)
				case '+':
					if (typeof a === 'string' || typeof b === 'string') return truncateUtf8(toText(a) + toText(b))
					return checked(toNumber(a) + toNumber(b), s)
				case '-':
					return checked(toNumber(a) - toNumber(b), s)
				case '*':
					return checked(toNumber(a) * toNumber(b), s)
				default: {
					const d = toNumber(b)
					if (d === 0) return 0
					return checked(n.op === '/' ? toNumber(a) / d : toNumber(a) % d, s)
				}
			}
		}
	}
}

// NaN e infinito → 0 y cuentan como error de ejecución
function checked(x: number, s: Scope): number {
	if (!Number.isFinite(x)) s.errors++
	return finite(x)
}

// Nunca lanza: un fallo (p. ej. un Scope defectuoso) da null y suma un error
export function evalExpr(expr: CompiledExpr, scope: Scope): Value {
	try {
		return evaluate(expr.ast, scope)
	} catch {
		scope.errors++
		return null
	}
}

// ---------- Texto con huecos (§8.4) ----------

export interface CompiledText {
	parts: (string | CompiledExpr)[]
}

export type CompileTextResult = ({ ok: true; text: CompiledText } & Analysis) | { ok: false; error: ExprError }

export function compileText(src: string, defs?: Defs): CompileTextResult {
	const parts: CompiledText['parts'] = []
	const deps = new Set<string>()
	const builtins = new Set<string>()
	const timelines = new Set<string>()
	const lists = new Set<string>()
	let all = false
	let timeDep = false
	let ext = false
	let nodes = 0
	let literal = ''
	const error = (message: string, pos: number, hint: string): CompileTextResult => ({
		ok: false,
		error: { code: 'expr_syntax', message, pos, hint },
	})

	for (let i = 0; i < src.length; i++) {
		const c = src[i]!
		const d = src[i + 1]
		if ((c === '{' && d === '{') || (c === '}' && d === '}')) {
			literal += c
			i++
		} else if (c === '\\' && d === 'n') {
			literal += '\n'
			i++
		} else if (c === '}') {
			return error(`«}» suelta en la posición ${i}`, i, 'Para escribir una llave usa }}')
		} else if (c === '{') {
			let end = i + 1
			for (let quoted = false; end < src.length && (quoted || src[end] !== '}'); end++)
				if (src[end] === "'") quoted = !quoted
			if (end >= src.length) return error(`Hueco sin cerrar en la posición ${i}`, i, 'Cierra con } o usa {{')
			const r = compileBody(src.slice(i + 1, end), defs)
			if (!r.ok) {
				const pos = i + 1 + r.error.pos
				return { ok: false, error: { ...r.error, pos, message: `${r.error.message} (posición ${pos} del texto)` } }
			}
			if (literal) parts.push(literal)
			literal = ''
			parts.push(r.expr)
			if (r.deps === 'all') all = true
			else for (const v of r.deps) deps.add(v)
			for (const v of r.builtins) builtins.add(v)
			for (const v of r.timelines) timelines.add(v)
			for (const v of r.lists) lists.add(v)
			timeDep ||= r.timeDep
			ext ||= r.ext
			nodes += r.nodes
			i = end
		} else literal += c
	}
	if (literal) parts.push(literal)
	return { ok: true, text: { parts }, deps: all ? 'all' : deps, builtins, timelines, lists, timeDep, ext, nodes }
}

export function evalText(text: CompiledText, scope: Scope, maxBytes = TEXT_MAX_BYTES): string {
	let out = ''
	for (const p of text.parts) out += typeof p === 'string' ? p : toText(evalExpr(p, scope))
	return truncateUtf8(out, maxBytes)
}
