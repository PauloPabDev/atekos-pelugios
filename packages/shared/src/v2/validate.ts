// Validación completa de plantillas y variables con errores que un agente pueda corregir solo (§13, §14, §15).
import type { z } from 'zod'
import { assetHash, canonicalJson } from './canon'
import {
	type CompileResult,
	type CompileTextResult,
	type CompiledText,
	type Scope,
	type Value,
	compileExpr,
	compileText,
	createScope,
	evalExpr,
	evalText,
	isExpression,
	toInt,
	toNumber,
	truthy,
	unescapeLiteral,
	utf8Length,
} from './expr'
import { parsePath } from './path'
import {
	type Action,
	type AssetMessage,
	type Element,
	ID,
	type Issue,
	type IssueCode,
	LIMITS,
	type TemplateV2,
	TemplateSchema,
	VAR_NAME,
	Vars,
	initialList,
	stripUi,
} from './schemas'

export interface AssetMeta {
	w: number
	h: number // de un fotograma
	n?: number
	fmt?: string
	bytes?: number
}

export interface ValidateOptions {
	// assets que existen en la pantalla; si no se pasa, no se comprueban las referencias
	assets?: Readonly<Record<string, AssetMeta>>
	// hello.caps, hello.limits y hello.display (w,h nativos en vertical)
	caps?: { items?: string[]; fonts?: string[]; fmts?: string[]; ext?: number | undefined }
	limits?: {
		tpl?: number
		msg?: number
		assets?: number
		vars?: number
		nodes?: number
		keys?: number
		brightness?: number
	}
	display?: { w: number; h: number }
}

export interface TemplateStats {
	bytes: number // JSON canónico en UTF-8
	nodes: number // Σ nodos × repeat
	area: number // píxeles, ver estimateArea
	elements: number // con repeat
	literals: number // bytes
	actionsPerTick: number // cota estática
	variables: string[]
	dynamicVars: boolean // usa var(): depende de cualquier variable
	assets: string[]
	timeDependent: boolean // §15
}

export type ValidateResult = { ok: true; template: TemplateV2; stats: TemplateStats } | { ok: false; issues: Issue[] }
export type ValidateVarsResult = { ok: true; vars: Vars } | { ok: false; issues: Issue[] }

const MAX_ISSUES = 100
const MAX_JSON_DEPTH = 16

type Path = (string | number)[]
const pointer = (path: readonly PropertyKey[]) =>
	path.map((p) => `/${String(p).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('')

class Issues {
	readonly list: Issue[] = []
	add(path: readonly PropertyKey[], code: IssueCode, message: string, hint: string) {
		if (this.list.length < MAX_ISSUES) this.list.push({ path: pointer(path), code, message, hint })
	}
}

// Antes de recorrer nada: anidamiento acotado (evita desbordar la pila) y sin claves __proto__ (zod las ignora)
function precheck(json: unknown, issues: Issues): boolean {
	const stack: [unknown, Path][] = [[json, []]]
	let ok = true
	while (stack.length) {
		const [v, path] = stack.pop()!
		if (typeof v !== 'object' || v === null) continue
		if (path.length >= MAX_JSON_DEPTH) {
			issues.add(path, 'bad_value', 'JSON demasiado anidado', 'Revisa la estructura')
			return false
		}
		for (const [k, child] of Object.entries(v)) {
			if (k === '__proto__') {
				issues.add([...path, k], 'bad_id', '«__proto__» no se admite como nombre', 'Usa otro nombre')
				ok = false
			}
			stack.push([child, [...path, Array.isArray(v) ? Number(k) : k]])
		}
	}
	return ok
}

const valueAt = (json: unknown, path: readonly PropertyKey[]) =>
	path.reduce<unknown>((v, k) => (v as Record<PropertyKey, unknown> | null | undefined)?.[k], json)

function fromZod(error: z.ZodError, json: unknown, issues: Issues) {
	for (const e of error.issues) {
		const path = e.path
		const absent = valueAt(json, path) === undefined
		if (e.code === 'custom') {
			const p = (e.params ?? {}) as { code?: IssueCode; hint?: string }
			issues.add(path, p.code ?? 'bad_value', e.message, p.hint ?? 'Revisa el valor')
		} else if (e.code === 'unrecognized_keys') {
			for (const k of e.keys)
				issues.add([...path, k], 'bad_value', `Propiedad desconocida «${k}»`, 'Quítala o revisa cómo se escribe')
		} else if (absent) issues.add(path, 'missing', `Falta «${String(path.at(-1))}»`, 'Añade esa propiedad')
		else if (e.code === 'invalid_union' && path.at(-1) === 'type')
			issues.add(path, 'unknown_type', `Tipo desconocido ${JSON.stringify(valueAt(json, path))}`, 'Revisa «type»')
		else if (e.code === 'too_big' && e.origin !== 'number')
			issues.add(path, 'limit', `Demasiados elementos (máximo ${e.maximum})`, 'Reduce la lista')
		else if (e.code === 'too_big' || e.code === 'too_small')
			issues.add(path, 'bad_range', 'Valor fuera de rango', 'Revisa el valor')
		else issues.add(path, 'bad_value', 'Tipo o valor no admitido', 'Revisa el formato de esta propiedad')
	}
}

// ---------- Recorrido semántico ----------

// Las listas de acciones que cuelgan de una acción (`then`, `else`, `do`)
const childLists = (a: Action): Action[][] => ('then' in a ? [a.then, a.else ?? []] : 'do' in a ? [a.do] : [])

export function* allActions(list: readonly Action[]): Generator<Action> {
	for (const a of list) {
		yield a
		for (const inner of childLists(a)) yield* allActions(inner)
	}
}

const EXT_VERBS = ['cycle', 'then', 'for', 'call', 'put', 'fill', 'seed'] as const

interface Cache {
	compiled: Map<string, CompileResult>
	texts: Map<string, CompileTextResult>
}

class Walker {
	readonly issues = new Issues()
	readonly cache: Cache = { compiled: new Map(), texts: new Map() }
	readonly variables = new Set<string>()
	readonly assets = new Set<string>()
	dynamicVars = false
	timeDependent = false
	nodes = 0
	elements = 0
	literals = 0
	// usa algo de §18 (menos `ui`)
	ext: boolean
	// usa algo de 2.4 (alert, screen.brightness, $brightness): necesita caps.ext ≥ 2; dónde se vio primero
	ext2At: Path | undefined
	alerts = 0
	private written = 0
	private readonly layerIds: Set<string>
	private readonly timelineIds: Set<string>

	constructor(
		readonly t: TemplateV2,
		readonly opts: ValidateOptions,
	) {
		this.layerIds = new Set(t.layers.map((l) => l.id))
		this.timelineIds = new Set(Object.keys(t.timelines ?? {}))
		this.ext = [t.lists, t.defs, t.functions].some((o) => Object.keys(o ?? {}).length > 0)
	}

	private use(
		path: Path,
		r: Extract<CompileResult | CompileTextResult, { ok: true }>,
		repeat: number,
		inRepeat: boolean,
	) {
		this.nodes += r.nodes * repeat
		if (r.deps === 'all') this.dynamicVars = true
		else for (const v of r.deps) this.variables.add(v)
		this.timeDependent ||= r.timeDep
		this.ext ||= r.ext
		if (r.builtins.has('$brightness')) this.ext2At ??= path
		for (const name of r.lists) this.list(path, name)
		if (r.builtins.has('$i') && !inRepeat)
			this.issues.add(path, 'bad_value', '$i solo vale dentro de un elemento con repeat', 'Añade repeat o quita $i')
		for (const name of r.timelines) if (!this.timelineIds.has(name)) this.unknownTimeline(path, name)
	}

	private unknownTimeline(path: Path, name: string) {
		this.issues.add(
			path,
			'unknown_timeline',
			`No existe la línea de tiempo «${name}»`,
			'Declárala en «timelines» o corrige el nombre',
		)
	}

	private list(path: Path, name: string) {
		if (!Object.hasOwn(this.t.lists ?? {}, name))
			this.issues.add(path, 'bad_value', `No existe la lista «${name}»`, 'Declárala en «lists»')
	}

	expr(path: Path, src: string, repeat = 1, inRepeat = false) {
		let r = this.cache.compiled.get(src)
		if (!r) this.cache.compiled.set(src, (r = compileExpr(src, this.t.defs)))
		if (r.ok) this.use(path, r, repeat, inRepeat)
		else this.issues.add(path, r.error.code, `${r.error.message} en «${src.slice(0, 80)}»`, r.error.hint)
	}

	// si es «=expr» la compila
	value(path: Path, v: unknown, repeat = 1, inRepeat = false) {
		if (isExpression(v)) this.expr(path, v, repeat, inRepeat)
	}

	private text(path: Path, src: string, repeat: number, inRepeat: boolean): CompiledText | undefined {
		const bytes = utf8Length(src)
		this.literals += bytes
		if (bytes > LIMITS.stringBytes) {
			const message = `El literal ocupa ${bytes} B (máximo ${LIMITS.stringBytes})`
			this.issues.add(path, 'limit', message, 'Acórtalo o repártelo en varios elementos')
			return undefined
		}
		// después del tope: lo que no cabe ni se compila ni queda en la caché que mide estimateArea
		let r = this.cache.texts.get(src)
		if (!r) this.cache.texts.set(src, (r = compileText(src, this.t.defs)))
		if (!r.ok) {
			this.issues.add(path, r.error.code, r.error.message, r.error.hint)
			return undefined
		}
		this.use(path, r, repeat, inRepeat)
		return r.text
	}

	element(e: Element, path: Path) {
		const repeat = e.repeat ?? 1
		const inRepeat = e.repeat !== undefined
		this.elements += repeat
		if (this.opts.caps?.items && !this.opts.caps.items.includes(e.type))
			this.unsupported([...path, 'type'], `el elemento «${e.type}»`)
		for (const [k, v] of Object.entries(e)) {
			if (k === 'pal')
				for (const [c, color] of Object.entries(v as Record<string, string>))
					this.value([...path, k, c], color, repeat, inRepeat)
			else if (k !== 'text' && k !== 'd' && k !== 'id') this.value([...path, k], v, repeat, inRepeat)
		}
		if ('pts' in e) this.literals += e.pts.length * 4
		if (e.type === 'sprite') for (const row of e.rows) this.literals += utf8Length(row)
		if (e.type === 'arc') {
			const radii = [e.rx, e.ry].filter((v) => v !== undefined).length
			if (e.r !== undefined && radii > 0)
				this.issues.add(path, 'bad_value', 'arc usa r, o bien rx y ry, no ambos', 'Quita uno')
			else if (e.r === undefined && radii < 2)
				this.issues.add(
					[...path, radii ? (e.rx === undefined ? 'rx' : 'ry') : 'r'],
					'missing',
					'Falta el radio',
					'Pon r, o rx y ry',
				)
		}
		if (e.type === 'text') {
			if (e.text !== undefined) this.text([...path, 'text'], e.text, repeat, inRepeat)
			if (e.scroll !== undefined && e.scroll !== 0) this.timeDependent = true
			const font = e.font ?? 'sans'
			if (this.opts.caps?.fonts && !this.opts.caps.fonts.includes(font))
				this.unsupported([...path, 'font'], `la fuente «${font}»`)
		}
		if (e.type === 'path') this.path(e.d, [...path, 'd'], repeat, inRepeat)
		if (e.type === 'image') this.image(e.asset, [...path, 'asset'])
	}

	private path(d: string, path: Path, repeat: number, inRepeat: boolean) {
		const text = this.text(path, d, repeat, inRepeat)
		if (!text) return
		const literalOnly = text.parts.every((p) => typeof p === 'string')
		const scope = this.initialScope(0)
		const rendered = evalText(text, scope, LIMITS.pathBytes + 1)
		if (utf8Length(rendered) > LIMITS.pathBytes)
			this.issues.add(path, 'limit', `d supera ${LIMITS.pathBytes} bytes`, 'Divide el trazo en varios elementos')
		const { commands, error } = parsePath(rendered)
		if (commands.length > LIMITS.pathCommands)
			this.issues.add(path, 'limit', `d supera ${LIMITS.pathCommands} comandos`, 'Divide el trazo en varios')
		else if (error && literalOnly)
			this.issues.add(path, 'bad_value', error, 'Solo M L H V Q C Z (y en minúscula) con sus números')
	}

	private image(asset: string, path: Path) {
		this.assets.add(asset)
		const { assets, caps } = this.opts
		if (!assets) return
		const meta = Object.hasOwn(assets, asset) ? assets[asset] : undefined
		if (!meta) this.issues.add(path, 'unknown_asset', `No existe el asset «${asset}»`, 'Súbelo antes o corrige el id')
		else if (meta.fmt && caps?.fmts && !caps.fmts.includes(meta.fmt)) this.unsupported(path, `el formato «${meta.fmt}»`)
	}

	private unsupported(path: Path, what: string) {
		this.issues.add(path, 'unsupported_by_device', `La pantalla no admite ${what}`, 'Usa algo de hello.caps')
	}

	layers() {
		const seen = new Set<string>()
		this.t.layers.forEach((layer, l) => {
			const path: Path = ['layers', l]
			if (seen.has(layer.id))
				this.issues.add([...path, 'id'], 'duplicate_id', `Capa «${layer.id}» repetida`, 'Cambia un id')
			seen.add(layer.id)
			for (const k of ['z', 'show', 'opacity', 'x', 'y'] as const) this.value([...path, k], layer[k])
			if (layer.clip?.type === 'poly') this.literals += layer.clip.pts.length * 4
			layer.items.forEach((e, i) => {
				if (this.elements <= LIMITS.elements) this.element(e, [...path, 'items', i])
			})
		})
		if (this.elements > LIMITS.elements)
			this.issues.add(['layers'], 'limit', `Más de ${LIMITS.elements} elementos (contando repeat)`, 'Reduce repeat')
	}

	private actions(list: readonly Action[], path: Path) {
		if (list.length > LIMITS.baseActionsPerList) this.ext = true
		list.forEach((a, i) => this.action(a, [...path, i]))
	}

	private action(a: Action, path: Path) {
		this.written++
		if (EXT_VERBS.some((verb) => Object.hasOwn(a, verb))) this.ext = true
		if (a.if !== undefined) this.expr([...path, 'if'], a.if)
		if ('set' in a)
			for (const [name, v] of Object.entries(a.set)) {
				this.varName([...path, 'set', name], name)
				this.value([...path, 'set', name], v)
			}
		if ('inc' in a) {
			this.variables.add(a.inc)
			this.value([...path, 'by'], a.by)
		}
		if ('toggle' in a) this.variables.add(a.toggle)
		for (const verb of ['front', 'back', 'z'] as const) {
			const layer = (a as Partial<Record<typeof verb, string>>)[verb]
			if (layer !== undefined && !this.layerIds.has(layer))
				this.issues.add([...path, verb], 'unknown_layer', `No existe la capa «${layer}»`, 'Usa el id de una capa')
		}
		for (const verb of ['play', 'pause', 'stop', 'seek'] as const) {
			const name = (a as Partial<Record<typeof verb, string>>)[verb]
			if (name !== undefined && !this.timelineIds.has(name)) this.unknownTimeline([...path, verb], name)
		}
		if ('z' in a || 'seek' in a) this.value([...path, 'to'], a.to)
		if ('play' in a) this.timeDependent = true
		if ('send' in a && a.data) {
			const entries = Object.entries(a.data)
			if (entries.length > LIMITS.eventData)
				this.issues.add([...path, 'data'], 'limit', `data admite ${LIMITS.eventData} claves`, 'Quita alguna')
			for (const [k, v] of entries) {
				if (!VAR_NAME.test(k))
					this.issues.add([...path, 'data', k], 'bad_id', `Clave no válida «${k}»`, `Debe cumplir ${VAR_NAME.source}`)
				this.value([...path, 'data', k], v)
			}
		}
		if ('brightness' in a) this.value([...path, 'brightness'], a.brightness)
		if ('alert' in a) this.alert(a.msg, path)
		if ('rotate' in a) this.value([...path, 'rotate'], a.rotate)
		if ('after' in a) {
			this.timeDependent = true
			this.value([...path, 'after'], a.after)
			this.actions(a.do, [...path, 'do'])
		}
		if ('then' in a) {
			this.actions(a.then, [...path, 'then'])
			this.actions(a.else ?? [], [...path, 'else'])
		}
		if ('for' in a) {
			this.varName([...path, 'for'], a.for)
			this.value([...path, 'from'], a.from)
			this.value([...path, 'to'], a.to)
			this.actions(a.do, [...path, 'do'])
		}
		if ('call' in a) {
			if (!Object.hasOwn(this.t.functions ?? {}, a.call))
				this.issues.add([...path, 'call'], 'bad_value', `No existe la función «${a.call}»`, 'Declárala en «functions»')
			for (const [name, v] of Object.entries(a.args ?? {})) {
				this.varName([...path, 'args', name], name)
				this.value([...path, 'args', name], v)
			}
		}
		if ('put' in a) {
			this.list([...path, 'put'], a.put)
			this.value([...path, 'i'], a.i)
			this.value([...path, 'v'], a.v)
		}
		if ('fill' in a) {
			this.list([...path, 'fill'], a.fill)
			this.value([...path, 'v'], a.v)
		}
		if ('seed' in a) this.value([...path, 'seed'], a.seed)
		if ('cycle' in a) {
			this.value([...path, 'by'], a.by)
			a.cycle.forEach((layer, i) => {
				const at = [...path, 'cycle', i]
				if (!this.layerIds.has(layer))
					this.issues.add(at, 'unknown_layer', `No existe la capa «${layer}»`, 'Usa el id de una capa')
				if (a.cycle.indexOf(layer) !== i)
					this.issues.add(at, 'duplicate_id', `Capa «${layer}» repetida en cycle`, 'Quita una')
			})
		}
	}

	// §5.2: «=expr» o texto con huecos («==» es el literal «=…»)
	private alert(msg: string, path: Path) {
		this.ext2At ??= path
		this.alerts++
		const p = [...path, 'msg']
		if (isExpression(msg)) return this.expr(p, msg)
		const text = this.text(p, unescapeLiteral(msg), 1, false)
		if (text?.parts.every((x) => typeof x === 'string')) {
			const bytes = utf8Length(evalText(text, createScope(), LIMITS.stringBytes))
			if (bytes > LIMITS.alertMsgBytes)
				this.issues.add(p, 'limit', `msg ocupa ${bytes} B (máximo ${LIMITS.alertMsgBytes})`, 'Acórtalo')
		}
	}

	functions() {
		const fns = this.t.functions ?? {}
		const names = Object.keys(fns)
		if (names.length > LIMITS.functions)
			this.issues.add(['functions'], 'limit', `Máximo ${LIMITS.functions} funciones`, 'Une alguna')
		for (const name of names) {
			if (!ID.test(name))
				this.issues.add(['functions', name], 'bad_id', `Nombre no válido «${name}»`, `Debe cumplir ${ID.source}`)
			this.actions(fns[name]!, ['functions', name])
		}
		const done = new Set<string>()
		const open = new Set<string>()
		const visit = (name: string) => {
			if (done.has(name)) return
			open.add(name)
			for (const a of allActions(fns[name]!)) {
				if (!('call' in a) || !Object.hasOwn(fns, a.call)) continue
				if (open.has(a.call))
					this.issues.add(['functions', name], 'bad_value', `«${a.call}» se llama a sí misma`, 'Usa for, no recursión')
				else visit(a.call)
			}
			open.delete(name)
			done.add(name)
		}
		names.forEach(visit)
		if (this.alerts > LIMITS.alerts)
			this.issues.add(['rules'], 'limit', `Más de ${LIMITS.alerts} acciones alert (${this.alerts})`, 'Quita alguna')
		if (this.written > LIMITS.actionsWritten)
			this.issues.add(['rules'], 'limit', `Más de ${LIMITS.actionsWritten} acciones escritas`, 'Usa for o funciones')
	}

	private varName(path: Path, name: string) {
		if (!VAR_NAME.test(name))
			this.issues.add(path, 'bad_id', `Nombre de variable no válido «${name}»`, `Debe cumplir ${VAR_NAME.source}`)
		else this.variables.add(name)
	}

	rules() {
		const needs: Record<string, 'ms' | 'var' | 'cond' | 'name'> = {
			every: 'ms',
			change: 'var',
			when: 'cond',
			event: 'name',
		}
		this.t.rules?.forEach((rule, r) => {
			const path: Path = ['rules', r]
			const need = needs[rule.on]
			if (need && rule[need] === undefined)
				this.issues.add([...path, need], 'missing', `«on: ${rule.on}» necesita «${need}»`, `Añade ${need}`)
			for (const k of ['ms', 'var', 'cond', 'name', 'in'] as const)
				if (rule[k] !== undefined && k !== need && !(k === 'in' && rule.on === 'tap'))
					this.issues.add([...path, k], 'bad_value', `«${k}» no se usa con «on: ${rule.on}»`, 'Quítalo')
			if (rule.on === 'every' || rule.on === 'frame') this.timeDependent = true
			if (rule.on === 'frame') this.ext = true
			if (rule.var !== undefined) this.variables.add(rule.var)
			if (rule.cond !== undefined) this.expr([...path, 'cond'], rule.cond)
			if (rule.if !== undefined) this.expr([...path, 'if'], rule.if)
			this.actions(rule.do, [...path, 'do'])
		})
	}

	data() {
		const vars = Object.entries(this.t.vars ?? {})
		checkVarSet(vars, ['vars'], this.issues)
		for (const [name] of vars) this.variables.add(name)

		if (this.t.screen?.brightness !== undefined) this.ext2At ??= ['screen', 'brightness']
		this.lists()
		this.defs()
		this.ui()

		const persisted = new Set<string>()
		this.t.persist?.forEach((name, i) => {
			if (persisted.has(name))
				this.issues.add(['persist', i], 'duplicate_id', `«${name}» repetida en persist`, 'Quita una')
			persisted.add(name)
			this.variables.add(name)
		})

		const timelines = Object.entries(this.t.timelines ?? {})
		if (timelines.length > LIMITS.timelines)
			this.issues.add(['timelines'], 'limit', `Máximo ${LIMITS.timelines} líneas de tiempo`, 'Une pistas')
		let tracks = 0
		for (const [name, tl] of timelines) {
			if (!ID.test(name))
				this.issues.add(['timelines', name], 'bad_id', `Nombre no válido «${name}»`, `Debe cumplir ${ID.source}`)
			if (tl.play) this.timeDependent = true
			tracks += tl.tracks.length
			tl.tracks.forEach((track, i) => {
				this.variables.add(track.var)
				let last = -1
				track.keys.forEach(([ms], k) => {
					const path: Path = ['timelines', name, 'tracks', i, 'keys', k]
					if (ms < 0 || ms > tl.dur)
						this.issues.add(path, 'bad_range', `La clave ${ms} ms está fuera de 0…${tl.dur}`, 'Ajusta ms o dur')
					else if (ms === last)
						this.issues.add(path, 'duplicate_key', `Dos claves en ${ms} ms`, 'Los ms deben ser distintos')
					else if (ms < last)
						this.issues.add(path, 'bad_range', `Claves desordenadas (${ms} tras ${last})`, 'Ordénalas por ms')
					last = ms
				})
			})
		}
		if (tracks > LIMITS.tracks)
			this.issues.add(['timelines'], 'limit', `Máximo ${LIMITS.tracks} pistas en total`, 'Quita pistas')
	}

	private lists() {
		const names = Object.keys(this.t.lists ?? {})
		if (names.length > LIMITS.lists) this.issues.add(['lists'], 'limit', `Máximo ${LIMITS.lists} listas`, 'Une alguna')
		for (const name of names)
			if (!VAR_NAME.test(name))
				this.issues.add(['lists', name], 'bad_id', `Nombre no válido «${name}»`, `Debe cumplir ${VAR_NAME.source}`)
	}

	private defs() {
		const defs = this.t.defs ?? {}
		const entries = Object.entries(defs)
		if (entries.length > LIMITS.defs) this.issues.add(['defs'], 'limit', `Máximo ${LIMITS.defs} defs`, 'Quita alguno')
		for (const [name, body] of entries) {
			const path = ['defs', name]
			if (!VAR_NAME.test(name) || name === 'true' || name === 'false' || name === 'null')
				this.issues.add(path, 'bad_id', `Nombre no válido «${name}»`, `Debe cumplir ${VAR_NAME.source}`)
			if (body.startsWith('=')) this.issues.add(path, 'bad_value', 'Un def se escribe sin «=»', 'Quita el «=»')
			else {
				const r = compileExpr(body, defs, [name])
				if (!r.ok) this.issues.add(path, r.error.code, `${r.error.message} en «${body.slice(0, 80)}»`, r.error.hint)
			}
		}
	}

	private ui() {
		const { inputs = {}, presets = [], buttons = {}, frase = '' } = this.t.ui ?? {}
		for (const [, name = ''] of frase.matchAll(/\{([^{}]*)\}/g))
			if (!Object.hasOwn(this.t.vars ?? {}, name) && !Object.hasOwn(this.t.lists ?? {}, name))
				this.issues.add(
					['ui', 'frase'],
					'bad_value',
					`La frase nombra «${name}», que no es un dato de la plantilla`,
					'Entre llaves va el nombre de una variable o de una lista',
				)
		if (Object.keys(inputs).length > LIMITS.uiInputs)
			this.issues.add(['ui', 'inputs'], 'limit', `Máximo ${LIMITS.uiInputs} inputs`, 'Quita alguno')
		for (const name of Object.keys(inputs))
			if (!VAR_NAME.test(name))
				this.issues.add(
					['ui', 'inputs', name],
					'bad_id',
					`Nombre no válido «${name}»`,
					`Debe cumplir ${VAR_NAME.source}`,
				)
		presets.forEach((p, i) => checkVarSet(Object.entries(p.vars ?? {}), ['ui', 'presets', i, 'vars'], this.issues))
		for (const key of Object.keys(buttons))
			if (!/^btn(1[0-5]|[0-9])\.(short|long|down|up)$/.test(key))
				this.issues.add(['ui', 'buttons', key], 'bad_id', `Botón no válido «${key}»`, 'Ejemplo: btn0.down')
	}

	// §18: un nombre es variable, lista o def, no dos cosas
	collisions() {
		const lists = Object.keys(this.t.lists ?? {})
		const defs = Object.keys(this.t.defs ?? {})
		const clash = (section: string, name: string, other: string) =>
			this.issues.add([section, name], 'duplicate_id', `«${name}» ya es ${other}`, 'Cambia un nombre')
		for (const name of lists) if (this.variables.has(name)) clash('lists', name, 'una variable')
		for (const name of defs)
			if (this.variables.has(name)) clash('defs', name, 'una variable')
			else if (lists.includes(name)) clash('defs', name, 'una lista')
	}

	get keys() {
		return Object.values(this.t.timelines ?? {}).reduce(
			(n, tl) => n + tl.tracks.reduce((m, tr) => m + tr.keys.length, 0),
			0,
		)
	}

	// Variables iniciales, con las líneas que arrancan solas en su primera clave
	private initialVars?: Map<string, Value>
	initialScope(i: number): Scope {
		if (!this.initialVars) {
			this.initialVars = new Map(Object.entries(this.t.vars ?? {}))
			for (const tl of Object.values(this.t.timelines ?? {}))
				if (tl.play) for (const tr of tl.tracks) this.initialVars.set(tr.var, tr.keys[0]![1])
		}
		const [w, h] = this.canvas
		return createScope({
			vars: this.initialVars,
			builtins: { $w: w, $h: h, $i: i },
			lists: Object.fromEntries(Object.entries(this.t.lists ?? {}).map(([name, def]) => [name, initialList(def)])),
			playing: (name) => this.t.timelines?.[name]?.play === true,
			rnd: () => 0,
		})
	}

	get canvas(): [number, number] {
		const { w, h } = this.opts.display ?? { w: 172, h: 320 }
		const rot = this.t.screen?.rot
		return rot === 90 || rot === 270 ? [h, w] : [w, h]
	}
}

// Σ área de las cajas recortadas al lienzo. Estimación estática: valores iniciales de las variables, se cuentan
// también los elementos ocultos por expresión (peor caso) y el texto sin `w` mide 0,6·size por carácter.
function estimateArea(walker: Walker): number {
	const [W, H] = walker.canvas
	let total = 0
	for (const layer of walker.t.layers) {
		if (layer.show === false) continue
		for (const e of layer.items) {
			if (e.show === false) continue
			for (let i = 0; i < (e.repeat ?? 1); i++) {
				const scope = walker.initialScope(i)
				const raw = (v: unknown): Value => {
					if (!isExpression(v)) return v as Value
					const r = walker.cache.compiled.get(v)
					return r?.ok ? evalExpr(r.expr, scope) : null
				}
				const n = (v: unknown, or = 0) => (v === undefined ? or : toInt(toNumber(raw(v))))
				const box = boxOf(e, n, raw, scope, walker)
				if (!box) continue
				const [x, y, w, h] = box
				const x0 = x + n(layer.x)
				const y0 = y + n(layer.y)
				total +=
					Math.max(0, Math.min(x0 + Math.max(w, 0), W) - Math.max(x0, 0)) *
					Math.max(0, Math.min(y0 + Math.max(h, 0), H) - Math.max(y0, 0))
			}
		}
	}
	return total
}

type Box = [x: number, y: number, w: number, h: number]

function around(points: [number, number][], grow: number): Box | undefined {
	if (!points.length) return undefined
	const xs = points.map((p) => p[0])
	const ys = points.map((p) => p[1])
	const x = Math.min(...xs) - Math.ceil(grow / 2)
	const y = Math.min(...ys) - Math.ceil(grow / 2)
	return [x, y, Math.max(...xs) - x + Math.ceil(grow / 2), Math.max(...ys) - y + Math.ceil(grow / 2)]
}

function boxOf(
	e: Element,
	n: (v: unknown, or?: number) => number,
	raw: (v: unknown) => Value,
	scope: Scope,
	walker: Walker,
): Box | undefined {
	switch (e.type) {
		case 'rect':
			return [n(e.x), n(e.y), n(e.w), n(e.h)]
		case 'circle':
		case 'ellipse':
		case 'arc': {
			const rx = Math.max(n('r' in e && e.r !== undefined ? e.r : 'rx' in e ? e.rx : 0), 0)
			const ry = Math.max(n('r' in e && e.r !== undefined ? e.r : 'ry' in e ? e.ry : 0), 0)
			return [n(e.x) - rx, n(e.y) - ry, 2 * rx, 2 * ry]
		}
		case 'line':
			return around(
				[
					[n(e.x1), n(e.y1)],
					[n(e.x2), n(e.y2)],
				],
				Math.max(n(e.lw, 1), 1),
			)
		case 'pixels':
			return around(
				e.pts.map(([x, y]) => [n(x), n(y)]),
				1,
			)
		case 'poly':
			return around(
				e.pts.map(([x, y]) => [n(x), n(y)]),
				n(e.lw, 1),
			)
		case 'path': {
			const r = walker.cache.texts.get(e.d)
			if (!r?.ok) return undefined
			const { commands } = parsePath(evalText(r.text, scope, LIMITS.pathBytes))
			return around(
				commands.flatMap((c) => c.p),
				n(e.lw, 1),
			)
		}
		case 'sprite': {
			const scale = Math.max(n(e.scale, 1), 1)
			return [n(e.x), n(e.y), Math.max(...e.rows.map((r) => [...r].length)) * scale, e.rows.length * scale]
		}
		case 'image': {
			const assets = walker.opts.assets
			const meta = assets && Object.hasOwn(assets, e.asset) ? assets[e.asset] : undefined
			const scale = Math.max(n(e.scale, 1), 1)
			return meta && [n(e.x), n(e.y), meta.w * scale, meta.h * scale]
		}
		case 'text': {
			const r = e.text === undefined ? undefined : walker.cache.texts.get(e.text)
			if (!r?.ok) return undefined
			const lines = evalText(r.text, scope).split('\n')
			const size = Math.max(n(e.size, 14), 1)
			const max = Math.max(n(e.lines, 1), 1)
			const count = e.wrap !== undefined && truthy(raw(e.wrap)) ? max : Math.min(lines.length, max)
			// A.8: 0,6·size por carácter (en enteros, para no depender del redondeo de 0,6)
			const width =
				e.w !== undefined ? n(e.w) : Math.ceil((Math.max(...lines.map((l) => [...l].length)) * size * 3) / 5)
			const shift =
				e.w !== undefined ? 0 : e.align === 'center' ? Math.floor(width / 2) : e.align === 'right' ? width : 0
			return [n(e.x) - shift, n(e.y), width, count * size + (count - 1) * n(e.gap)]
		}
	}
}

// Cota de acciones en un tick: todas las reglas disparan (change/when, en las 4 pasadas) y vencen a la vez
// los 8 `after` más largos. `exact` es false si un `for` tiene límites calculados: entonces solo corta la pantalla.
function actionsPerTick(t: TemplateV2): { total: number; exact: boolean } {
	const fns = t.functions ?? {}
	const memo = new Map<string, number>()
	let exact = true
	const bound = (list: readonly Action[], depth: number): number =>
		list.reduce((sum, a) => sum + 1 + inner(a, depth), 0)
	const inner = (a: Action, depth: number): number => {
		if ('then' in a) return Math.max(bound(a.then, depth), bound(a.else ?? [], depth))
		if ('for' in a) {
			let count: number = LIMITS.forIterations
			if (typeof a.from === 'number' && typeof a.to === 'number')
				count = Math.min(Math.max(toInt(a.to) - toInt(a.from) + 1, 0), count)
			else exact = false
			return count * (1 + bound(a.do, depth))
		}
		if (!('call' in a) || depth >= LIMITS.callDepth || !Object.hasOwn(fns, a.call)) return 0
		const key = `${depth} ${a.call}`
		let n = memo.get(key)
		if (n === undefined) memo.set(key, (n = bound(fns[a.call]!, depth + 1)))
		return n
	}

	let total = 0
	const after = new Map<string, number>()
	const afters = (list: readonly Action[]) => {
		for (const a of allActions(list)) if ('after' in a) after.set(a.id, Math.max(after.get(a.id) ?? 0, bound(a.do, 0)))
	}
	for (const rule of t.rules ?? []) {
		if (rule.on === 'tap') continue
		total += bound(rule.do, 0) * (rule.on === 'change' || rule.on === 'when' ? 4 : 1)
		afters(rule.do)
	}
	Object.values(fns).forEach(afters)
	total = [...after.values()]
		.sort((a, b) => b - a)
		.slice(0, LIMITS.after)
		.reduce((s, n) => s + n, total)
	return { total, exact }
}

function walk(t: TemplateV2, opts: ValidateOptions): Walker {
	const walker = new Walker(t, opts)
	walker.data()
	walker.layers()
	walker.rules()
	walker.functions()
	walker.collisions()
	return walker
}

// ¿Necesita `hello.caps.ext`? (§18.1). La plantilla debe ser válida.
export function requiredExt(template: TemplateV2): 0 | 1 | 2 {
	const w = walk(template, {})
	return w.ext2At ? 2 : w.ext || actionsPerTick(template).total > LIMITS.baseActionsPerTick ? 1 : 0
}
export const usesExt = (template: TemplateV2): boolean => requiredExt(template) > 0

export function validateTemplate(json: unknown, opts: ValidateOptions = {}): ValidateResult {
	const early = new Issues()
	if (!precheck(json, early)) return { ok: false, issues: early.list }

	const bytes = utf8Length(canonicalJson(json))
	if (bytes > LIMITS.templateBytes) {
		early.add([], 'limit', `La plantilla ocupa ${bytes} B (máximo ${LIMITS.templateBytes})`, 'Redúcela')
		return { ok: false, issues: early.list }
	}

	const parsed = TemplateSchema.safeParse(json)
	if (!parsed.success) {
		fromZod(parsed.error, json, early)
		return { ok: false, issues: early.list }
	}
	const template = json as TemplateV2
	const walker = walk(template, opts)
	// lo que viaja a la pantalla no lleva `ui`
	const sent = template.ui ? utf8Length(canonicalJson(stripUi(template))) : bytes

	const { issues } = walker
	const limits = opts.limits ?? {}
	const [w, h] = walker.canvas
	// no se estima si hay demasiados elementos: el trabajo dejaría de estar acotado
	const area = walker.elements <= LIMITS.elements ? estimateArea(walker) : 0
	const { total: perTick, exact } = actionsPerTick(template)
	if (opts.caps && !((opts.caps.ext ?? 0) >= 1) && (walker.ext || perTick > LIMITS.baseActionsPerTick))
		issues.add(
			[],
			'unsupported_by_device',
			'La pantalla no admite las novedades 2.1 que usa la plantilla',
			'Actualiza el firmware a 2.1 o quita listas, defs, funciones, bucles y demás de §18',
		)
	if (opts.caps && (opts.caps.ext ?? 0) < 2 && walker.ext2At)
		issues.add(
			walker.ext2At,
			'unsupported_by_device',
			'La pantalla no admite las novedades 2.4 que usa la plantilla (alert, screen.brightness o $brightness)',
			'Actualiza el firmware a 2.4 o quítalas',
		)
	const topBrightness = limits.brightness ?? LIMITS.brightness
	if (template.screen?.brightness !== undefined && template.screen.brightness > topBrightness)
		issues.add(
			['screen', 'brightness'],
			'limit',
			`screen.brightness ${template.screen.brightness} supera el máximo ${topBrightness}`,
			`Usa de 1 a ${topBrightness}`,
		)
	const assetBytes = [...walker.assets].reduce(
		(s, a) => s + (opts.assets && Object.hasOwn(opts.assets, a) ? (opts.assets[a]!.bytes ?? 0) : 0),
		0,
	)

	const cap = (path: Path, used: number, max: number, what: string, hint: string, code: IssueCode = 'limit') => {
		if (used > max) issues.add(path, code, `${what}: ${used} (máximo ${max})`, hint)
	}
	cap(['timelines'], walker.keys, LIMITS.keys, 'Claves de línea de tiempo', 'Usa menos claves')
	cap(['layers'], walker.nodes, LIMITS.totalNodes, 'Nodos de expresiones × repeat', 'Simplifica o baja repeat')
	cap(['layers'], area, LIMITS.areaFactor * w * h, 'Píxeles pintados por fotograma', 'Menos capas a pantalla completa')
	if (exact) cap(['rules'], perTick, LIMITS.actionsPerTick, 'Acciones por tick', 'Reduce acciones')
	cap(['layers'], walker.literals, LIMITS.literalBytes, 'Bytes de literales (pts, rows, text, d)', 'Usa assets')
	cap(['layers'], walker.assets.size, LIMITS.assets, 'Assets distintos', 'Reutiliza assets')
	cap(['layers'], assetBytes, LIMITS.assetBytes, 'Bytes de assets', 'Reduce imágenes')

	// lo que anuncia la pantalla prevalece hacia abajo
	const device = (path: Path, used: number, max: number | undefined, what: string) =>
		max !== undefined && cap(path, used, max, `La pantalla limita ${what}`, 'Reduce la plantilla', 'budget_exceeded')
	device([], sent, limits.tpl, 'los bytes de plantilla')
	// envoltorio {"type":"template","rev":"…16…","template":…}
	device([], sent + 57, limits.msg, 'los bytes por mensaje')
	device(['vars'], Object.keys(template.vars ?? {}).length, limits.vars, 'las variables')
	device(['layers'], walker.nodes, limits.nodes, 'los nodos')
	device(['timelines'], walker.keys, limits.keys, 'las claves')
	device(['layers'], assetBytes, limits.assets, 'los bytes de assets')

	if (issues.list.length) return { ok: false, issues: issues.list }
	return {
		ok: true,
		template,
		stats: {
			bytes,
			nodes: walker.nodes,
			area,
			elements: walker.elements,
			literals: walker.literals,
			actionsPerTick: perTick,
			variables: [...walker.variables].sort(),
			dynamicVars: walker.dynamicVars,
			assets: [...walker.assets].sort(),
			timeDependent: walker.timeDependent,
		},
	}
}

function checkVarSet(all: [string, unknown][], base: Path, issues: Issues, max: number = LIMITS.vars) {
	// los arreglos son de listas: no cuentan como variables
	const entries = all.filter(([, v]) => !Array.isArray(v))
	if (entries.length > LIMITS.vars) issues.add(base, 'limit', `Máximo ${LIMITS.vars} variables`, 'Quita variables')
	else if (entries.length > max)
		issues.add(base, 'budget_exceeded', `La pantalla admite ${max} variables`, 'Quita variables')
	let total = 0
	for (const [name, v] of entries) {
		if (!VAR_NAME.test(name))
			issues.add([...base, name], 'bad_id', `Nombre de variable no válido «${name}»`, `Debe cumplir ${VAR_NAME.source}`)
		if (typeof v === 'string') total += utf8Length(v)
	}
	if (total > LIMITS.varTotalBytes)
		issues.add(base, 'limit', `Los textos de las variables suman más de ${LIMITS.varTotalBytes} B`, 'Acórtalos')
}

// Cuerpo de un `vars`: {nombre: escalar | null}; `lists` son las listas declaradas, que admiten números en un arreglo
export function validateVars(
	json: unknown,
	opts: Pick<ValidateOptions, 'limits'> & { lists?: readonly string[] } = {},
): ValidateVarsResult {
	const issues = new Issues()
	if (!precheck(json, issues)) return { ok: false, issues: issues.list }
	const parsed = Vars.safeParse(json)
	if (!parsed.success) fromZod(parsed.error, json, issues)
	else {
		const entries = Object.entries(parsed.data)
		checkVarSet(entries, [], issues, opts.limits?.vars)
		for (const [name, v] of entries) {
			const list = opts.lists?.includes(name) ?? false
			if (v !== null && Array.isArray(v) !== list)
				issues.add(
					[name],
					'bad_value',
					list ? `«${name}» es una lista` : `«${name}» no es una lista declarada`,
					list ? 'Manda un arreglo de números o null' : 'Usa un número, texto, booleano o null',
				)
		}
	}
	return issues.list.length || !parsed.success ? { ok: false, issues: issues.list } : { ok: true, vars: parsed.data }
}

// Lo que la pantalla comprueba antes de guardar un asset (§7, A.7). [] = correcto
export function verifyAsset(asset: AssetMessage): Issue[] {
	const issues = new Issues()
	if (asset.w * asset.h * asset.n > LIMITS.assetPixels)
		issues.add([], 'limit', `w·h·n supera ${LIMITS.assetPixels}`, 'Reduce la imagen')
	else if (assetHash(asset) !== asset.hash)
		issues.add(['hash'], 'asset_mismatch', 'El hash no coincide con los datos', 'Vuelve a subir el asset')
	return issues.list
}
