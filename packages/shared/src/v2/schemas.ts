// Esquemas zod de MDP2: forma, tipos y rangos. Lo semántico (sintaxis de expresiones, referencias, topes
// agregados) está en validate.ts: para aceptar una plantilla usa validateTemplate, no solo TemplateSchema.
import { z } from 'zod'
import { BASE64 } from '../image'
import {
	EXPR_MAX_CHARS,
	EXPR_MAX_DEPTH,
	EXPR_MAX_NODES,
	TEXT_MAX_BYTES,
	isExpression,
	parseColor,
	utf8Length,
} from './expr'

// §13
export const LIMITS = {
	templateBytes: 64 * 1024,
	frameBytes: 8192,
	messageBytes: 1024 * 1024,
	fragmentBytes: 6000,
	vars: 128,
	varTextBytes: TEXT_MAX_BYTES,
	varTotalBytes: 8 * 1024,
	exprChars: EXPR_MAX_CHARS,
	exprNodes: EXPR_MAX_NODES,
	exprDepth: EXPR_MAX_DEPTH,
	pts: 256,
	polyPts: 64,
	pathCommands: 64,
	pathBytes: 2048,
	stringBytes: 2048, // `text` o `d` tal como se escriben (A.9)
	spriteSize: 64,
	repeat: 64,
	layers: 16,
	elements: 256,
	rules: 64,
	actionsPerRule: 32, // por lista: `do`, `then`, `else` o función (§18.11)
	timelines: 8,
	tracks: 32,
	keys: 512,
	after: 8,
	eventQueue: 16,
	eventData: 16,
	persist: 16,
	assets: 32,
	assetBytes: 1024 * 1024,
	assetPixels: 65536,
	totalNodes: 4096,
	areaFactor: 8,
	actionsPerTick: 1024,
	// lo que admite una pantalla 2.0: pasarse necesita caps.ext
	baseActionsPerList: 16,
	baseActionsPerTick: 512,
	actionsWritten: 512,
	actionNesting: 4,
	functions: 16,
	callDepth: 4,
	defs: 32,
	lists: 8,
	listSize: 128,
	forIterations: 256,
	uiInputs: 32,
	uiPresets: 16,
	uiDesc: 160, // 2.4 (§9): ui.desc, en caracteres
	uiInputDesc: 80,
	uiFrase: 240, // la plantilla dicha en una frase (solo panel)
	brightness: 50, // 2.4 (§6.3): tope de brillo (= hello.limits.brightness)
	alerts: 8, // 2.4 (§5.2): acciones `alert` escritas por plantilla
	alertMsgBytes: 80,
	literalBytes: 12 * 1024,
	maxMs: 86_400_000,
} as const

// §14
export const ISSUE_CODES = [
	'expr_syntax',
	'expr_unknown_fn',
	'expr_too_long',
	'unknown_type',
	'bad_value',
	'bad_range',
	'bad_id',
	'missing',
	'duplicate_id',
	'duplicate_key',
	'unknown_layer',
	'unknown_asset',
	'unknown_timeline',
	'limit',
	'budget_exceeded',
	'asset_mismatch',
	'unsupported_by_device',
	'frag_invalid',
	'storage_failed',
] as const
export type IssueCode = (typeof ISSUE_CODES)[number]

export interface Issue {
	path: string // JSON Pointer
	code: IssueCode
	message: string
	hint: string
}

export const TEMPLATE_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/
export const ID = /^[a-z0-9][a-z0-9_-]{0,23}$/
export const EVENT_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/
export const VAR_NAME = /^[a-z_][a-z0-9_]{0,31}$/
export const ALERT_CODE = /^[a-z0-9_]{1,24}$/
export const ALERT_LEVELS = ['info', 'warn', 'error'] as const

export const ELEMENT_TYPES = [
	'pixels',
	'sprite',
	'line',
	'rect',
	'circle',
	'ellipse',
	'arc',
	'poly',
	'path',
	'text',
	'image',
] as const
export type ElementType = (typeof ELEMENT_TYPES)[number]
export const FONTS = ['mono', 'sans', 'pixel'] as const
export const ASSET_FORMATS = ['idx', 'rgb'] as const

// ---------- Piezas ----------

export type Expr = `=${string}`
type Problem = [code: IssueCode, message: string, hint: string]

const field = <T>(check: (v: unknown) => Problem | undefined) =>
	z.custom<T>().superRefine((v, ctx) => {
		const p: Problem | undefined =
			v === undefined ? ['missing', 'Falta esta propiedad obligatoria', 'Añádela'] : check(v)
		if (p) ctx.addIssue({ code: 'custom', message: p[1], params: { code: p[0], hint: p[2] } })
	})

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const EXPR_HINT = 'o una expresión que empiece por «=»'

function numberProblem(v: unknown, min: number, max: number, int: boolean): Problem | undefined {
	if (typeof v !== 'number' || !Number.isFinite(v))
		return ['bad_value', 'Debe ser un número', `Usa un número de ${min} a ${max}`]
	if (int && !Number.isInteger(v)) return ['bad_value', 'Debe ser un entero', 'Quita los decimales']
	if (v < min || v > max)
		return ['bad_range', `${v} está fuera del rango ${min}…${max}`, `Usa un valor de ${min} a ${max}`]
	return undefined
}

// Literal o expresión
const num = (min: number, max: number, int = false) =>
	field<number | Expr>((v) => {
		if (isExpression(v)) return undefined
		const p = numberProblem(v, min, max, int)
		return p && [p[0], p[1], `${p[2]} ${EXPR_HINT}`]
	})
// Solo literal
const literalInt = (min: number, max: number) => field<number>((v) => numberProblem(v, min, max, true))

const coord = num(-4096, 4095)
const size = num(0, 4096)
const unit = num(0, 1)
const bool = field<boolean | Expr>((v) =>
	typeof v === 'boolean' || isExpression(v)
		? undefined
		: ['bad_value', 'Debe ser true o false', `Usa true, false ${EXPR_HINT}`],
)
const literalBool = field<boolean>((v) =>
	typeof v === 'boolean' ? undefined : ['bad_value', 'Debe ser true o false', 'Usa true o false'],
)

const isColor = (v: unknown) => typeof v === 'string' && (v === 'none' || parseColor(v) !== null)
const COLOR_HINT = 'Usa #RGB, #RRGGBB, #RRGGBBAA o "none"'
const color = field<string>((v) =>
	isColor(v) || isExpression(v) ? undefined : ['bad_value', 'Color no válido', `${COLOR_HINT} ${EXPR_HINT}`],
)
const literalColor = field<string>((v) => (isColor(v) ? undefined : ['bad_value', 'Color no válido', COLOR_HINT]))

const oneOf = <const T extends readonly (string | number)[]>(...options: T) =>
	field<T[number]>((v) =>
		(options as readonly unknown[]).includes(v)
			? undefined
			: ['bad_value', 'Valor no admitido', `Usa uno de: ${options.map((o) => JSON.stringify(o)).join(', ')}`],
	)

const matching = (re: RegExp) =>
	field<string>((v) =>
		typeof v === 'string' && re.test(v)
			? undefined
			: ['bad_id', `Identificador no válido: ${JSON.stringify(v)?.slice(0, 60)}`, `Debe cumplir ${re.source}`],
	)
const id = matching(ID)
const eventName = matching(EVENT_NAME)
const varName = matching(VAR_NAME)
const alertCode = matching(ALERT_CODE)

// Solo comprueba que sea texto: la sintaxis de huecos y expresiones se valida aparte
const str = field<string>((v) =>
	typeof v === 'string' ? undefined : ['bad_value', 'Debe ser un texto', 'Usa comillas'],
)
// Texto de hasta `max` caracteres (no bytes)
const strMax = (max: number) =>
	field<string>((v) =>
		typeof v !== 'string'
			? ['bad_value', 'Debe ser un texto', 'Usa comillas']
			: [...v].length > max
				? ['limit', `El texto supera ${max} caracteres`, 'Acórtalo']
				: undefined,
	)

export type Scalar = number | string | boolean | null

function scalarProblem(v: unknown): Problem | undefined {
	if (typeof v === 'string')
		return utf8Length(v) > LIMITS.varTextBytes
			? ['limit', `El texto supera ${LIMITS.varTextBytes} bytes`, 'Acórtalo']
			: undefined
	if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return undefined
	return ['bad_value', 'Solo se admiten números, textos, booleanos o null', 'No uses listas ni objetos']
}

export const VarValue = field<Scalar>(scalarProblem)
const TemplateVars = z.record(z.string(), VarValue)

const isNumbers = (v: unknown): v is number[] =>
	Array.isArray(v) && v.every((n) => typeof n === 'number' && Number.isFinite(n))
// Lo que viaja en `vars`: además de escalares, un arreglo de números para una lista declarada (§18.6)
export const Vars = z.record(
	z.string(),
	field<Scalar | number[]>((v) => (isNumbers(v) ? undefined : scalarProblem(v))),
)
export type Vars = z.infer<typeof Vars>
export type VarsValue = Vars[string] // escalar o, para una lista, sus números

// Valor de una acción: literal escalar o «=expr» («==…» es el literal «=…»)
const actionValue = field<Scalar>((v) => (isExpression(v) ? undefined : scalarProblem(v)))

// `if` y `cond`: el «=» es opcional
const condition = field<string>((v) =>
	typeof v === 'string'
		? undefined
		: ['bad_value', 'La condición es un texto con una expresión', 'Ejemplo: "ventas >= meta"'],
)

const points = (min: number, max: number) =>
	field<[number, number][]>((v) => {
		const hint = `Usa de ${min} a ${max} puntos [[x,y],…] con literales`
		if (!Array.isArray(v)) return ['bad_value', 'pts debe ser una lista de puntos literales', hint]
		if (v.length > max) return ['limit', `Demasiados puntos (${v.length} > ${max})`, hint]
		if (v.length < min) return ['bad_range', `Faltan puntos (mínimo ${min})`, hint]
		const ok = v.every(
			(p) => Array.isArray(p) && p.length === 2 && p.every((c) => !numberProblem(c, -4096, 4095, false)),
		)
		return ok ? undefined : ['bad_value', 'Cada punto es [x, y] con números de -4096 a 4095', hint]
	})

const rows = field<string[]>((v) => {
	const hint = `Usa una lista de textos de hasta ${LIMITS.spriteSize}×${LIMITS.spriteSize}`
	if (!Array.isArray(v) || !v.every((r) => typeof r === 'string') || v.length === 0)
		return ['bad_value', 'rows debe ser una lista de textos', hint]
	if (v.length > LIMITS.spriteSize || v.some((r) => [...(r as string)].length > LIMITS.spriteSize))
		return ['limit', `El sprite supera ${LIMITS.spriteSize}×${LIMITS.spriteSize}`, hint]
	return undefined
})

const palette = field<Record<string, string>>((v) => {
	const hint = 'Cada clave es un carácter (no «.» ni espacio) y cada valor un color o «=expr»'
	const ok =
		isObject(v) &&
		Object.entries(v).every(
			([k, c]) => [...k].length === 1 && k !== '.' && k !== ' ' && (isColor(c) || isExpression(c)),
		)
	return ok ? undefined : ['bad_value', 'Paleta no válida', hint]
})

const dash = field<[number, number]>((v) =>
	Array.isArray(v) && v.length === 2 && v.every((n) => !numberProblem(n, 0, 4096, true)) && v[0] + v[1] > 0
		? undefined
		: ['bad_value', 'dash debe ser [on, off] con enteros y on+off > 0', 'Ejemplo: [4, 2]'],
)

// ---------- Capas y elementos ----------

const common = {
	show: bool.optional(),
	alpha: unit.optional(),
	erase: bool.optional(),
	// solo aparece en mensajes de error
	id: field<string>((v) =>
		typeof v === 'string' && v.length <= 32 ? undefined : ['bad_id', 'id de elemento no válido', 'Texto de hasta 32'],
	).optional(),
	repeat: literalInt(1, LIMITS.repeat).optional(),
}
const at = { x: coord.optional(), y: coord.optional() }
const painted = (maxLw: number) => ({ fill: color.optional(), color: color.optional(), lw: num(0, maxLw).optional() })
const cap = oneOf('butt', 'round').optional()

export const PixelsElement = z.strictObject({
	type: z.literal('pixels'),
	...common,
	pts: points(1, LIMITS.pts),
	color: color.optional(),
})
export const SpriteElement = z.strictObject({
	type: z.literal('sprite'),
	...common,
	...at,
	rows,
	pal: palette,
	scale: num(1, 8, true).optional(),
})
export const LineElement = z.strictObject({
	type: z.literal('line'),
	...common,
	x1: coord,
	y1: coord,
	x2: coord,
	y2: coord,
	color: color.optional(),
	lw: num(0, 32).optional(),
	cap,
	dash: dash.optional(),
})
export const RectElement = z.strictObject({
	type: z.literal('rect'),
	...common,
	...at,
	w: size,
	h: size,
	r: size.optional(),
	...painted(32),
})
export const CircleElement = z.strictObject({
	type: z.literal('circle'),
	...common,
	...at,
	r: size,
	...painted(32),
})
export const EllipseElement = z.strictObject({
	type: z.literal('ellipse'),
	...common,
	...at,
	rx: size,
	ry: size,
	...painted(32),
})
export const ArcElement = z.strictObject({
	type: z.literal('arc'),
	...common,
	...at,
	r: size.optional(),
	rx: size.optional(),
	ry: size.optional(),
	start: coord,
	end: coord,
	ccw: bool.optional(),
	chord: bool.optional(),
	...painted(32),
	cap,
})
export const PolyElement = z.strictObject({
	type: z.literal('poly'),
	...common,
	pts: points(2, LIMITS.polyPts),
	closed: bool.optional(),
	...painted(8),
})
export const PathElement = z.strictObject({ type: z.literal('path'), ...common, d: str, ...painted(8) })
export const TextElement = z.strictObject({
	type: z.literal('text'),
	...common,
	...at,
	text: str.optional(),
	font: oneOf(...FONTS).optional(),
	size: num(1, 320).optional(),
	color: color.optional(),
	align: oneOf('left', 'center', 'right').optional(),
	w: size.optional(),
	wrap: bool.optional(),
	lines: num(1, 64, true).optional(),
	gap: size.optional(),
	scroll: size.optional(),
})
export const ImageElement = z.strictObject({
	type: z.literal('image'),
	...common,
	...at,
	asset: id,
	scale: num(1, 8, true).optional(),
	frame: num(-4096, 4095).optional(),
	flip: oneOf('x', 'y', 'xy').optional(),
})

export const Element = z.discriminatedUnion('type', [
	PixelsElement,
	SpriteElement,
	LineElement,
	RectElement,
	CircleElement,
	EllipseElement,
	ArcElement,
	PolyElement,
	PathElement,
	TextElement,
	ImageElement,
])
export type Element = z.infer<typeof Element>

const lit = (min: number, max: number) => field<number>((v) => numberProblem(v, min, max, false))
const clipCoord = lit(-4096, 4095)
const clipSize = lit(0, 4096)
export const Clip = z.discriminatedUnion('type', [
	z.strictObject({
		type: z.literal('rect'),
		x: clipCoord,
		y: clipCoord,
		w: clipSize,
		h: clipSize,
		r: clipSize.optional(),
	}),
	z.strictObject({ type: z.literal('circle'), x: clipCoord, y: clipCoord, r: clipSize }),
	z.strictObject({ type: z.literal('ellipse'), x: clipCoord, y: clipCoord, rx: clipSize, ry: clipSize }),
	z.strictObject({ type: z.literal('poly'), pts: points(2, LIMITS.polyPts) }),
])

export const Layer = z.strictObject({
	id,
	z: num(-4096, 4095).optional(),
	show: bool.optional(),
	opacity: unit.optional(),
	...at,
	clip: Clip.optional(),
	items: z.array(Element),
})
export type Layer = z.infer<typeof Layer>

// ---------- Reglas, acciones y líneas de tiempo ----------

const only = { if: condition.optional() }
const ACTION_SCHEMAS = {
	set: z.strictObject({ set: z.record(z.string(), actionValue), ...only }),
	inc: z.strictObject({ inc: varName, by: num(-9e9, 9e9).optional(), ...only }),
	toggle: z.strictObject({ toggle: varName, ...only }),
	front: z.strictObject({ front: id, ...only }),
	back: z.strictObject({ back: id, ...only }),
	z: z.strictObject({
		z: id,
		to: field<number | Expr | null>((v) =>
			v === null || isExpression(v) ? undefined : numberProblem(v, -4096, 4095, false),
		),
		...only,
	}),
	play: z.strictObject({ play: id, ...only }),
	pause: z.strictObject({ pause: id, ...only }),
	stop: z.strictObject({ stop: id, ...only }),
	seek: z.strictObject({ seek: id, to: num(0, LIMITS.maxMs), ...only }),
	cycle: z.strictObject({
		cycle: field<string[]>((v) =>
			Array.isArray(v) && v.length >= 2 && v.length <= LIMITS.layers && v.every((l) => ID.test(String(l)))
				? undefined
				: ['bad_value', 'cycle es una lista de 2 a 16 ids de capa', 'Ejemplo: ["f0","f1","f2"]'],
		),
		by: num(-9e9, 9e9).optional(),
		...only,
	}),
	// bifurcación (§18.3): cada elemento lo comprueba checkAction
	then: z.strictObject({
		if: condition,
		then: z.array(z.unknown()).min(1).max(LIMITS.actionsPerRule),
		else: z.array(z.unknown()).max(LIMITS.actionsPerRule).optional(),
	}),
	for: z.strictObject({
		for: varName,
		from: num(-9e9, 9e9),
		to: num(-9e9, 9e9),
		do: z.array(z.unknown()).max(LIMITS.actionsPerRule),
		...only,
	}),
	call: z.strictObject({ call: id, args: z.record(z.string(), actionValue).optional(), ...only }),
	put: z.strictObject({ put: varName, i: num(-9e9, 9e9), v: actionValue, ...only }),
	fill: z.strictObject({ fill: varName, v: actionValue, ...only }),
	seed: z.strictObject({ seed: num(-9e9, 9e9), ...only }),
	send: z.strictObject({ send: eventName, data: z.record(z.string(), actionValue).optional(), ...only }),
	// cada elemento de `do` lo comprueba checkAction (no se anida otro after)
	after: z.strictObject({
		after: num(0, LIMITS.maxMs),
		id,
		do: z.array(z.unknown()).max(LIMITS.actionsPerRule),
		...only,
	}),
	cancel: z.strictObject({ cancel: id, ...only }),
	brightness: z.strictObject({ brightness: num(0, 100), ...only }),
	// 2.4 (§5.2): `msg` es «=expr» o un texto con huecos; ≤ 80 B tras evaluar. Necesita caps.ext ≥ 2
	alert: z.strictObject({ alert: alertCode, level: oneOf(...ALERT_LEVELS).optional(), msg: str, ...only }),
	rotate: z.strictObject({
		rotate: field<0 | 90 | 180 | 270 | Expr>((v) =>
			[0, 90, 180, 270].includes(v as number) || isExpression(v)
				? undefined
				: ['bad_value', 'Giro no admitido', 'Usa 0, 90, 180, 270 o «=expr»'],
		),
		...only,
	}),
}
type Verb = keyof typeof ACTION_SCHEMAS
export const ACTION_VERBS = Object.keys(ACTION_SCHEMAS) as Verb[]

type SimpleAction = z.infer<(typeof ACTION_SCHEMAS)[Exclude<Verb, 'after' | 'then' | 'for'>]>
export interface AfterAction {
	after: number | Expr
	id: string
	do: Action[] // sin otro `after`
	if?: string | undefined
}
export interface IfAction {
	if: string
	then: Action[]
	else?: Action[] | undefined
}
export interface ForAction {
	for: string
	from: number | Expr
	to: number | Expr
	do: Action[]
	if?: string | undefined
}
export type Action = SimpleAction | AfterAction | IfAction | ForAction

// `level`: anidamiento de la lista que contiene la acción (la de la regla o la función es 1)
function checkAction(v: unknown, ctx: z.RefinementCtx, path: (string | number)[], level: number, inAfter: boolean) {
	const problem = (code: IssueCode, message: string, hint: string) =>
		ctx.addIssue({ code: 'custom', message, path, params: { code, hint } })
	const verbs = isObject(v) ? ACTION_VERBS.filter((k) => Object.hasOwn(v, k)) : []
	const [verb] = verbs
	if (!verb)
		return problem('unknown_type', 'Acción desconocida', `Cada acción tiene uno de: ${ACTION_VERBS.join(', ')}`)
	if (verbs.length > 1) return problem('bad_value', `Una acción, un verbo (hay ${verbs.join(' y ')})`, 'Sepáralas')
	if (verb === 'after' && inAfter)
		return problem('bad_value', 'Un after no puede contener otro after', 'Usa otra regla')
	const r = ACTION_SCHEMAS[verb].safeParse(v)
	if (!r.success)
		for (const issue of r.error.issues)
			ctx.addIssue({ ...issue, path: [...path, ...issue.path] } as Parameters<typeof ctx.addIssue>[0])
	for (const key of verb === 'then' ? ['then', 'else'] : verb === 'after' || verb === 'for' ? ['do'] : []) {
		const inner = (v as Record<string, unknown>)[key]
		if (!Array.isArray(inner)) continue
		if (level >= LIMITS.actionNesting)
			return problem('limit', `Las listas de acciones anidan más de ${LIMITS.actionNesting} niveles`, 'Usa una función')
		inner
			.slice(0, LIMITS.actionsPerRule)
			.forEach((a, i) => checkAction(a, ctx, [...path, key, i], level + 1, inAfter || verb === 'after'))
	}
}

export const Action = z.custom<Action>().superRefine((v, ctx) => checkAction(v, ctx, [], 1, false))

const TRIGGER = /^(start|connect|disconnect|every|change|when|event|tap|frame|btn(1[0-5]|[0-9])\.(short|long|down|up))$/

export const Rule = z.strictObject({
	on: field<string>((v) =>
		typeof v === 'string' && TRIGGER.test(v)
			? undefined
			: [
					'bad_value',
					'Disparador desconocido',
					'Usa start, connect, disconnect, btn0.short|long|down|up (0–15), every, frame, change, when, event o tap',
				],
	),
	ms: literalInt(50, LIMITS.maxMs).optional(),
	var: varName.optional(),
	cond: condition.optional(),
	name: eventName.optional(),
	in: z.strictObject({ x: clipCoord, y: clipCoord, w: clipSize, h: clipSize }).optional(),
	if: condition.optional(),
	do: z.array(Action).max(LIMITS.actionsPerRule),
})
export type Rule = z.infer<typeof Rule>

const keys = field<[number, Scalar][]>((v) => {
	const hint = 'Usa pares [ms, valor] con ms enteros crecientes, ej. [[0,0],[500,360]]'
	if (!Array.isArray(v) || v.length === 0) return ['bad_value', 'keys debe ser una lista de claves', hint]
	const ok = v.every(
		(k) => Array.isArray(k) && k.length === 2 && Number.isInteger(k[0]) && !isExpression(k[1]) && !scalarProblem(k[1]),
	)
	return ok ? undefined : ['bad_value', 'Cada clave es [ms entero, valor literal]', hint]
})

export const Track = z.strictObject({
	var: varName,
	keys,
	ease: oneOf('linear', 'in', 'out', 'inout').optional(),
	loop: literalBool.optional(),
})
export const Timeline = z.strictObject({
	dur: literalInt(1, LIMITS.maxMs),
	loop: literalBool.optional(),
	play: literalBool.optional(),
	tracks: z.array(Track),
})
export type Timeline = z.infer<typeof Timeline>

export const Screen = z.strictObject({
	rot: oneOf(0, 90, 180, 270, 'auto').optional(),
	bg: literalColor.optional(),
	fps: literalInt(1, 30).optional(),
	// 2.4 (§6.3): el tope real (`limits.brightness`) lo aplica validateTemplate
	brightness: literalInt(1, 100).optional(),
})

const List = field<number[] | { size: number; fill?: number }>((v) => {
	const hint = `Usa de 1 a ${LIMITS.listSize} números [0,0,0] o {"size":64,"fill":0}`
	const bad: Problem = ['bad_value', 'Lista no válida', hint]
	if (Array.isArray(v)) {
		if (v.length > LIMITS.listSize) return ['limit', `La lista supera ${LIMITS.listSize} números`, hint]
		return v.length && isNumbers(v) ? undefined : bad
	}
	if (!isObject(v) || Object.keys(v).some((k) => k !== 'size' && k !== 'fill')) return bad
	if (v.fill !== undefined && !isNumbers([v.fill])) return bad
	return numberProblem(v.size, 1, LIMITS.listSize, true)
})

// Los valores con los que arranca una lista (una copia)
export const initialList = (def: number[] | { size: number; fill?: number | undefined }): number[] =>
	Array.isArray(def) ? [...def] : new Array<number>(def.size).fill(def.fill ?? 0)

// §18.9: solo la usa el servidor (stripUi antes de enviar)
export const Ui = z.strictObject({
	title: str.optional(),
	desc: strMax(LIMITS.uiDesc).optional(), // 2.4 (§9)
	/** La plantilla dicha en una frase con sus datos entre llaves: «Hoy van {total} en {pedidos} pedidos.» */
	frase: strMax(LIMITS.uiFrase).optional(),
	inputs: z
		.record(
			z.string(),
			z.strictObject({
				label: str.optional(),
				desc: strMax(LIMITS.uiInputDesc).optional(),
				type: oneOf('number', 'text', 'bool', 'color', 'list'),
				min: lit(-9e9, 9e9).optional(),
				max: lit(-9e9, 9e9).optional(),
				step: lit(0, 9e9).optional(),
				options: z.array(VarValue).optional(),
			}),
		)
		.optional(),
	presets: z
		.array(z.strictObject({ name: str, event: eventName.optional(), vars: Vars.optional() }))
		.max(LIMITS.uiPresets)
		.optional(),
	buttons: z.record(z.string(), str).optional(),
})
export type Ui = z.infer<typeof Ui>

export const TemplateSchema = z.strictObject({
	id: matching(TEMPLATE_ID),
	screen: Screen.optional(),
	vars: TemplateVars.optional(),
	persist: z.array(varName).max(LIMITS.persist).optional(),
	layers: z.array(Layer).max(LIMITS.layers),
	timelines: z.record(z.string(), Timeline).optional(),
	rules: z.array(Rule).max(LIMITS.rules).optional(),
	lists: z.record(z.string(), List).optional(),
	defs: z.record(z.string(), str).optional(),
	functions: z.record(z.string(), z.array(Action).max(LIMITS.actionsPerRule)).optional(),
	ui: Ui.optional(),
})
export type TemplateV2 = z.infer<typeof TemplateSchema>

// Lo que se envía a la pantalla: sin `ui`
export function stripUi(template: TemplateV2): TemplateV2 {
	const sent = { ...template }
	delete sent.ui
	return sent
}

// ---------- Mensajes (§10) ----------
// Los campos desconocidos se descartan (z.object): permite ampliar el protocolo sin romper.

const int = z.number().int().min(0)
const hex16 = z.string().regex(/^[0-9a-f]{16}$/)
const eventData = TemplateVars.refine(
	(d) => Object.keys(d).length <= LIMITS.eventData,
	`Máximo ${LIMITS.eventData} claves`,
)

const helloFields = {
	protocol: z.literal(2),
	deviceId: z.string().regex(/^md-[0-9a-f]{12}$/),
	boot: int.max(0xffffffff),
	fw: z.string().max(64),
	display: z.object({
		w: int.min(1),
		h: int.min(1),
		rot: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
		fps: int,
		// número de botones o lista de índices lógicos (el contrato no lo fija)
		buttons: z.union([int.max(16), z.array(int.max(15)).max(16)]),
		touch: z.boolean(),
	}),
	caps: z.object({
		items: z.array(z.string().max(16)).max(32),
		fonts: z.array(z.string().max(16)).max(16),
		fmts: z.array(z.string().max(16)).max(16),
		ext: int.optional(),
	}),
	limits: z.object({
		tpl: int,
		msg: int,
		assets: int,
		vars: int,
		nodes: int,
		keys: int,
		brightness: int.max(100).optional(),
	}),
	have: z.object({
		tpl: z.object({ id: z.string().regex(TEMPLATE_ID), rev: hex16 }).nullable(),
		assets: z.record(z.string().regex(ID), hex16),
	}),
	board: z.string().max(64).optional(),
	// 2.2 (§19), en bytes. `catch`: una medida rara no deja a la pantalla sin conectar
	mem: z.object({ heap: int, block: int, fs: int, arena: int, state: int }).optional().catch(undefined),
}

export const HelloMessage = z.object({ type: z.literal('hello'), ...helloFields })
export const AckMessage = z.object({
	type: z.literal('ack'),
	of: z.enum(['template', 'asset']),
	ok: z.boolean(),
	rev: hex16.optional(),
	id: z.string().regex(ID).optional(),
	reason: z.enum(ISSUE_CODES).optional(),
})
export const DeviceEventMessage = z.object({
	type: z.literal('event'),
	id: int,
	name: z.string().regex(EVENT_NAME),
	data: eventData.default({}),
	uptime: int,
})
export const NeedMessage = z.object({
	type: z.literal('need'),
	what: z.enum(['asset', 'template']),
	id: z.string().max(40).optional(),
})
export const InfoMessage = z.object({
	type: z.literal('info'),
	...z.object(helloFields).partial().shape,
	heap: int,
	uptime: int,
	errors: int,
	fps: z.number().min(0),
	rssi: z.number(),
})
// §18.10: respuesta a `cmd state`
export const StateMessage = z.object({
	type: z.literal('state'),
	tpl: z.object({ id: z.string().regex(TEMPLATE_ID), rev: hex16 }).nullable(),
	vars: TemplateVars,
	lists: z.record(z.string(), z.array(z.number())).optional(),
	z: z.record(z.string(), z.number().int()),
	rot: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
	brightness: int.max(100),
	fps: z.number().min(0),
	errors: int,
	uptime: int,
})
export type StateMessage = z.infer<typeof StateMessage>
export const ClientMessage = z.discriminatedUnion('type', [
	StateMessage,
	HelloMessage,
	AckMessage,
	DeviceEventMessage,
	NeedMessage,
	InfoMessage,
])
export type ClientMessage = z.infer<typeof ClientMessage>

export const TemplateMessage = z.object({ type: z.literal('template'), rev: hex16, template: TemplateSchema })
export const AssetMessage = z
	.object({
		type: z.literal('asset'),
		id: z.string().regex(ID),
		hash: hex16,
		w: int.min(1).max(320),
		h: int.min(1).max(320),
		n: int.min(1).max(64),
		fmt: z.enum(ASSET_FORMATS),
		z: z.enum(['rle', 'none']),
		key: z
			.string()
			.regex(/^[0-9a-f]{4}$/)
			.optional(),
		data: z.string().regex(BASE64),
	})
	.refine((a) => a.w * a.h * a.n <= LIMITS.assetPixels, `w·h·n supera ${LIMITS.assetPixels}`)
export type AssetMessage = z.infer<typeof AssetMessage>
export const VarsMessage = z.object({ type: z.literal('vars'), mode: z.enum(['set', 'replace']), v: Vars })
export const ServerEventMessage = z.object({
	type: z.literal('event'),
	name: z.string().regex(EVENT_NAME),
	v: Vars.optional(),
})
const cmd = z.literal('cmd')
export const CmdMessage = z.discriminatedUnion('op', [
	z.object({ type: cmd, op: z.literal('brightness'), percent: int.max(100) }),
	z.object({ type: cmd, op: z.literal('info') }),
	z.object({ type: cmd, op: z.literal('state') }),
	z.object({ type: cmd, op: z.literal('reboot') }),
	z.object({ type: cmd, op: z.literal('clear') }),
	z.object({ type: cmd, op: z.literal('tz'), offset: z.number().int().min(-86400).max(86400) }),
	z.object({
		type: cmd,
		op: z.literal('rotate'),
		rot: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
	}),
])
export const ServerAckMessage = z.object({ type: z.literal('ack'), of: z.literal('event'), id: int })
export const FragMessage = z
	.object({
		type: z.literal('frag'),
		id: z.union([int, z.string().min(1).max(32)]),
		seq: int,
		count: int.min(1),
		bytes: int.min(1).max(LIMITS.messageBytes),
		data: z
			.string()
			.max((LIMITS.fragmentBytes / 3) * 4)
			.regex(BASE64),
	})
	.superRefine((f, ctx) => {
		const { fragmentBytes: size } = LIMITS
		if (f.seq >= f.count || f.bytes <= (f.count - 1) * size || f.bytes > f.count * size)
			ctx.addIssue({ code: 'custom', message: 'seq, count y bytes no cuadran', params: { code: 'frag_invalid' } })
	})
export const ServerMessage = z.union([
	TemplateMessage,
	AssetMessage,
	VarsMessage,
	ServerEventMessage,
	CmdMessage,
	ServerAckMessage,
	FragMessage,
])
export type ServerMessage = z.infer<typeof ServerMessage>
