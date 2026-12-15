// Motor de referencia de MDP2 (CONTRATO §9 y §15). Determinista: el tiempo solo avanza con advance(), y cada
// llamada a advance/setVars/event/button/setOnline es UN tick. La plantilla debe haber pasado validateTemplate.
import { rgb888 } from '../image'
import { type AssetInput, type DecodedAsset, decodeAsset } from './assets'
import { templateRev } from './canon'
import { type Frame, clamp, compose } from './compose'
import {
	type CompiledExpr,
	type CompiledText,
	type Scope,
	type Value,
	compileExpr,
	compileText,
	evalExpr,
	evalText,
	isExpression,
	toInt,
	toNumber,
	toText,
	truncateUtf8,
	truthy,
	unescapeLiteral,
} from './expr'
import {
	type Action,
	LIMITS,
	type Rule,
	type StateMessage,
	type TemplateV2,
	type Timeline,
	initialList,
	stripUi,
} from './schemas'

export type Rot = 0 | 90 | 180 | 270

export interface EngineOptions {
	assets?: Readonly<Record<string, AssetInput>> | undefined // mensajes `asset` por id
	now?: number | undefined // segundos Unix UTC al cargar; sin él la hora no es válida ($now, $hh… = 0)
	tzOffset?: number | undefined // segundos (cmd tz)
	online?: boolean | undefined // defecto true
	rnd?: (() => number) | undefined // [0,1) para rnd() y rand() sin `seed`; por defecto, secuencia fija
	deviceId?: string | undefined // `md-…`, para $id y $uid; sin él, '' y 0
	rot?: Rot | undefined // gira sobre screen.rot
	persisted?: Readonly<Record<string, Value>> | undefined // lo guardado en flash (§10.5)
	// 2.4 (§6.3): brillo base de la pantalla (`cmd brightness` o el de fábrica). Defecto 100: los vectores lo dan por supuesto
	baseBrightness?: number | undefined
	// 2.4 (§8): el estado de la plantilla activa que esta sustituye (`engine.state()`). Mismo id: se conserva lo
	// declarado y se descarta el resto. Otro id: todo vuelve al valor inicial y lo `persisted` no se hereda
	previous?: Pick<StateMessage, 'tpl' | 'vars' | 'lists'> | undefined
}

// Una acción `alert` ejecutada (§5.2). El canal (límite 1 por code cada 60 s, `alert` por cable) es de quien la consume
export interface TemplateAlert {
	code: string
	level: 'info' | 'warn' | 'error'
	msg: string // ya evaluado, ≤ 80 B
}

// §8.4: se queda con los valores de lo que la plantilla declara (`vars` y `lists`); `pruned` son los nombres que caen
export function pruneValues<T>(
	values: Readonly<Record<string, T>>,
	template: Pick<TemplateV2, 'vars' | 'lists'>,
): { values: Record<string, T>; pruned: string[] } {
	const kept: Record<string, T> = {}
	const pruned: string[] = []
	for (const [name, v] of Object.entries(values))
		if (Object.hasOwn(template.vars ?? {}, name) || Object.hasOwn(template.lists ?? {}, name)) kept[name] = v
		else pruned.push(name)
	return { values: kept, pruned }
}

export interface Send {
	name: string
	data: Record<string, Value>
}

// Lo que trae un `vars` del servidor: un arreglo solo vale para una lista declarada (§18.6)
export type ServerVars = Readonly<Record<string, Value | readonly number[]>>

export interface Engine {
	setVars(mode: 'set' | 'replace', v: ServerVars): void
	event(name: string, v?: ServerVars): void
	button(n: number, edge: 'down' | 'up'): void
	setOnline(online: boolean): void
	advance(ms: number): void
	render(): Frame
	vars(): Record<string, Value>
	lists(): Record<string, number[]>
	order(): string[] // ids de capa, de abajo arriba
	state(): StateMessage // la respuesta a `cmd state` (§18.10), sin recorte a 8192 B
	takeSends(): Send[]
	takeAlerts(): TemplateAlert[] // las acciones `alert` desde la última llamada
	setBaseBrightness(percent: number): void // `cmd brightness`: fija el base y el actual
	persisted(): Record<string, Value>
	readonly errors: number
	readonly t: number
	readonly rot: Rot
	readonly brightness: number // el actual (lo que lee $brightness)
	readonly baseBrightness: number
}

const LONG_MS = 700
const SENDS_PER_SECOND = 10

const sanitize = (v: unknown): Value =>
	typeof v === 'string'
		? truncateUtf8(v)
		: typeof v === 'number'
			? Number.isFinite(v)
				? v || 0
				: 0
			: typeof v === 'boolean'
				? v
				: null

const ease = (t: number, mode = 'linear') =>
	mode === 'in'
		? t * t
		: mode === 'out'
			? 1 - (1 - t) * (1 - t)
			: mode === 'inout'
				? t < 0.5
					? 2 * t * t
					: 1 - 2 * (1 - t) * (1 - t)
				: t

// Valor de una pista en `pos` ms: antes de la primera clave vale la primera; no numéricos saltan
function sample(track: Timeline['tracks'][number], pos: number): Value {
	const { keys } = track
	const period = keys[keys.length - 1]![0]
	const t = track.loop && period > 0 ? pos % period : pos
	let i = 0
	while (i + 1 < keys.length && keys[i + 1]![0] <= t) i++
	const [t0, v0] = keys[i]!
	const next = keys[i + 1]
	if (!next || t <= t0 || typeof v0 !== 'number' || typeof next[1] !== 'number') return v0
	return v0 + (next[1] - v0) * ease((t - t0) / (next[0] - t0), track.ease)
}

// xorshift32. Sin `seed` la semilla es fija (el motor es reproducible); en la pantalla es aleatorio de verdad
function sequence(s = 0x9e3779b9) {
	return () => {
		s ^= s << 13
		s ^= s >>> 17
		s ^= s << 5
		return (s >>> 0) / 2 ** 32
	}
}

export function createEngine(template: TemplateV2, options: EngineOptions = {}): Engine {
	const initial = new Map(Object.entries(template.vars ?? {}).map(([k, v]) => [k, sanitize(v)]))
	const vars = new Map(initial)
	const rules = template.rules ?? []
	const timelines = new Map(
		Object.entries(template.timelines ?? {}).map(([name, def]) => [name, { def, pos: 0, playing: !!def.play }]),
	)
	const afters = new Map<string, { due: number; actions: Action[] }>()
	const pressed = new Map<number, { at: number; long: boolean }>()
	const zOverrides = new Map<string, number>()
	const serverSent = new Set<string>()
	const everyNext = new Map<number, number>()
	const last = new Map<number, Value>() // change: valor visto; when: condición
	const assets = new Map<string, DecodedAsset>()
	const missing = new Set<string>()
	const exprs = new Map<string, CompiledExpr | null>()
	const texts = new Map<string, CompiledText | null>()
	const lists = new Map(Object.entries(template.lists ?? {}).map(([k, def]) => [k, initialList(def)]))
	const rnd = options.rnd ?? sequence()
	// tras `seed`, la lógica usa esta secuencia; el dibujo no la consume (si no, dependería de cuántas veces se pinta)
	let seeded: (() => number) | undefined
	let drawing = false
	const tz = options.tzOffset ?? 0
	let sends: Send[] = []
	let sentAt: number[] = []
	let t = 0
	let tick = 0
	let i = 0
	let executed = 0
	let online = options.online ?? true
	const clampPercent = (n: number) => clamp(Math.floor(n + 0.5), 0, 100)
	let baseBrightness = clampPercent(options.baseBrightness ?? 100)
	// el brillo que pide la plantilla vale mientras está activa (§6.3): al sustituirla se crea otro motor con el base
	let brightness = clampPercent(template.screen?.brightness ?? baseBrightness)
	let alerts: TemplateAlert[] = []
	let rot: Rot = options.rot ?? (typeof template.screen?.rot === 'number' ? (template.screen.rot as Rot) : 0)

	const size = () => (rot === 90 || rot === 270 ? [320, 172] : [172, 320]) as [number, number]

	function builtin(name: string): Value {
		switch (name) {
			case '$w':
				return size()[0]
			case '$h':
				return size()[1]
			case '$t':
				return t
			case '$tick':
				return tick
			case '$i':
				return i
			case '$online':
				return online
			case '$id':
				return options.deviceId ?? ''
			case '$uid':
				return parseInt(options.deviceId?.slice(-8) ?? '', 16) || 0
		}
		if (name === '$brightness') return brightness
		if (name.startsWith('$b')) return pressed.has(Number(name.slice(2)))
		if (options.now === undefined) return 0
		const now = Math.floor(options.now + t / 1000)
		if (name === '$now') return now
		const d = new Date((now + tz) * 1000)
		const parts: Record<string, number> = {
			$hh: d.getUTCHours(),
			$mm: d.getUTCMinutes(),
			$ss: d.getUTCSeconds(),
			$dow: d.getUTCDay(),
			$day: d.getUTCDate(),
			$mon: d.getUTCMonth() + 1,
			$year: d.getUTCFullYear(),
		}
		return parts[name] ?? 0
	}

	const scope: Scope = {
		getVar: (name) => vars.get(name),
		builtin,
		tl: (name) => timelines.get(name)?.pos ?? 0,
		playing: (name) => timelines.get(name)?.playing ?? false,
		list: (name) => lists.get(name),
		rnd: () => (seeded && !drawing ? seeded() : rnd()),
		errors: 0,
	}

	function evaluate(src: string): Value {
		let e = exprs.get(src)
		if (e === undefined) {
			const r = compileExpr(src, template.defs)
			exprs.set(src, (e = r.ok ? r.expr : null))
		}
		if (e) return evalExpr(e, scope)
		scope.errors++
		return null
	}

	// literal, «=expr» o «==literal»
	const value = (v: unknown): Value =>
		typeof v === 'string' && v.startsWith('=') ? (v[1] === '=' ? v.slice(1) : evaluate(v)) : (v as Value)

	function text(src: string, maxBytes: number): string {
		let c = texts.get(src)
		if (c === undefined) {
			const r = compileText(src, template.defs)
			texts.set(src, (c = r.ok ? r.text : null))
		}
		if (c) return evalText(c, scope, maxBytes)
		scope.errors++
		return ''
	}

	function assign(name: string, v: Value) {
		if (!vars.has(name) && vars.size >= LIMITS.vars) scope.errors++
		else vars.set(name, sanitize(v))
	}

	function reset(name: string) {
		const list = template.lists && Object.hasOwn(template.lists, name) ? template.lists[name] : undefined
		if (list) lists.set(name, initialList(list))
		else if (initial.has(name)) vars.set(name, initial.get(name)!)
		else vars.delete(name)
	}

	function writeTimeline({ def, pos }: { def: Timeline; pos: number }) {
		for (const track of def.tracks) assign(track.var, sample(track, pos))
	}

	// mientras corre, la línea de tiempo manda sobre el servidor (§9.3)
	const animated = (name: string) =>
		[...timelines.values()].some((tl) => tl.playing && tl.def.tracks.some((tr) => tr.var === name))

	function serverVars(mode: 'set' | 'replace', v: ServerVars) {
		if (mode === 'replace')
			for (const name of serverSent)
				if (!Object.hasOwn(v, name)) {
					reset(name)
					serverSent.delete(name)
				}
		for (const [name, raw] of Object.entries(v)) {
			if (raw === null) {
				reset(name)
				serverSent.delete(name)
				continue
			}
			const list = lists.get(name)
			// arreglo para lo que no es lista, o escalar para una lista: se ignora
			if (!!list !== Array.isArray(raw)) {
				scope.errors++
				continue
			}
			serverSent.add(name)
			if (list)
				lists.set(
					name,
					list.map((_, k) => toNumber((raw as number[])[k] ?? 0)),
				)
			else if (!animated(name)) assign(name, raw as Value)
		}
	}

	// z efectivo: el fijado por acción o el valor actual de la propiedad (por defecto, el índice)
	const layerZ = (id: string): number => {
		const set = zOverrides.get(id)
		if (set !== undefined) return set
		const index = template.layers.findIndex((l) => l.id === id)
		const z = template.layers[index]?.z
		return z === undefined ? index : toInt(toNumber(value(z)))
	}

	// de abajo arriba por (z efectivo, índice en el arreglo)
	const sorted = (ids: readonly string[]) =>
		ids
			.map((id) => ({ id, z: layerZ(id), index: template.layers.findIndex((l) => l.id === id) }))
			.sort((a, b) => a.z - b.z || a.index - b.index)

	// §18.2
	function cycle(ids: readonly string[], by: number) {
		const layers = sorted(ids)
		const slots: number[] = []
		for (const { z } of layers) slots.push(slots.length ? Math.max(z, slots.at(-1)! + 1) : z)
		const n = layers.length
		const m = ((by % n) + n) % n
		if (m) layers.forEach(({ id }, k) => zOverrides.set(id, clamp(slots[(k + m) % n]!, -1e6, 1e6)))
	}

	const ms = (v: unknown) => clamp(Math.floor(toNumber(value(v)) + 0.5), 0, LIMITS.maxMs)

	// cada acción y cada vuelta de `for` cuentan una; lo que pasa del tope se descarta y suma un error por tick
	function spend(): boolean {
		if (executed < LIMITS.actionsPerTick) {
			executed++
			return true
		}
		if (executed === LIMITS.actionsPerTick) {
			executed++
			scope.errors++
		}
		return false
	}

	// `calls`: profundidad de llamadas a funciones
	function run(actions: readonly Action[], calls = 0) {
		for (const a of actions) {
			// con `then`, `if` no es una guarda sino la bifurcación
			if (!('then' in a) && a.if !== undefined && !truthy(evaluate(a.if))) continue
			if (!spend()) return
			action(a, calls)
		}
	}

	function action(a: Action, calls: number) {
		if ('set' in a) for (const [name, v] of Object.entries(a.set)) assign(name, value(v))
		else if ('inc' in a) {
			const sum = toNumber(vars.get(a.inc) ?? null) + (a.by === undefined ? 1 : toNumber(value(a.by)))
			if (!Number.isFinite(sum)) scope.errors++
			assign(a.inc, sum)
		} else if ('toggle' in a) {
			const v = vars.get(a.toggle) ?? null
			assign(a.toggle, typeof v === 'number' ? (truthy(v) ? 0 : 1) : !truthy(v))
		} else if ('front' in a || 'back' in a) {
			const id = 'front' in a ? a.front : a.back
			const others = template.layers.filter((l) => l.id !== id).map((l) => layerZ(l.id))
			if (others.length) zOverrides.set(id, 'front' in a ? Math.max(...others) + 1 : Math.min(...others) - 1)
		} else if ('z' in a) {
			const to = a.to === null ? null : value(a.to)
			if (to === null) zOverrides.delete(a.z)
			else zOverrides.set(a.z, clamp(Math.floor(toNumber(to) + 0.5), -4096, 4095))
		} else if ('play' in a) {
			const tl = timelines.get(a.play)
			if (!tl || tl.playing) return
			if (!tl.def.loop && tl.pos >= tl.def.dur) tl.pos = 0
			tl.playing = true
		} else if ('pause' in a) {
			const tl = timelines.get(a.pause)
			if (tl) tl.playing = false
		} else if ('stop' in a) {
			const tl = timelines.get(a.stop)
			if (tl) [tl.playing, tl.pos] = [false, 0]
		} else if ('seek' in a) {
			const tl = timelines.get(a.seek)
			if (tl) tl.pos = Math.min(ms(a.to), tl.def.dur)
		} else if ('send' in a) {
			const data: Record<string, Value> = {}
			for (const [k, v] of Object.entries(a.data ?? {})) data[k] = value(v)
			sentAt = sentAt.filter((at) => at > t - 1000)
			if (sentAt.length >= SENDS_PER_SECOND) return // §12.4
			sentAt.push(t)
			sends.push({ name: a.send, data })
		} else if ('after' in a) {
			const due = t + ms(a.after)
			// mismo id sustituye (y pasa al final de la cola); con 8 pendientes el nuevo se descarta
			if (!afters.delete(a.id) && afters.size >= LIMITS.after) return
			afters.set(a.id, { due, actions: a.do })
		} else if ('then' in a) run(truthy(evaluate(a.if)) ? a.then : (a.else ?? []), calls)
		else if ('for' in a) {
			const from = toInt(toNumber(value(a.from)))
			const to = Math.min(toInt(toNumber(value(a.to))), from + LIMITS.forIterations - 1)
			for (let k = from; k <= to && spend(); k++) {
				assign(a.for, k)
				run(a.do, calls)
			}
		} else if ('call' in a) {
			const fn =
				template.functions && Object.hasOwn(template.functions, a.call) ? template.functions[a.call] : undefined
			if (!fn) return
			if (calls >= LIMITS.callDepth) {
				scope.errors++
				return
			}
			// primero se evalúan todos los argumentos y luego se asignan
			const args = Object.entries(a.args ?? {}).map(([name, v]) => [name, value(v)] as const)
			for (const [name, v] of args) assign(name, v)
			run(fn, calls + 1)
		} else if ('put' in a) {
			const list = lists.get(a.put)
			const k = Math.floor(toNumber(value(a.i)) + 0.5)
			const v = toNumber(value(a.v))
			if (list && k >= 0 && k < list.length) list[k] = v
		} else if ('fill' in a) lists.get(a.fill)?.fill(toNumber(value(a.v)))
		else if ('seed' in a) {
			const state = ((Math.floor(toNumber(value(a.seed)) + 0.5) >>> 0) ^ 0x9e3779b9) >>> 0
			seeded = sequence(state || 1)
		} else if ('cycle' in a) cycle(a.cycle, a.by === undefined ? 1 : toInt(toNumber(value(a.by))))
		else if ('cancel' in a) afters.delete(a.cancel)
		else if ('brightness' in a) brightness = clampPercent(toNumber(value(a.brightness)))
		else if ('alert' in a)
			alerts.push({
				code: a.alert,
				level: a.level ?? 'info',
				msg: isExpression(a.msg)
					? truncateUtf8(toText(evaluate(a.msg)), LIMITS.alertMsgBytes)
					: text(unescapeLiteral(a.msg), LIMITS.alertMsgBytes),
			})
		else if ('rotate' in a) {
			const r = toNumber(value(a.rotate))
			if (r === 0 || r === 90 || r === 180 || r === 270) rot = r
		}
	}

	function fire(rule: Rule) {
		if (rule.if === undefined || truthy(evaluate(rule.if))) run(rule.do)
	}

	// change/when: true si la regla debe dispararse (y recuerda lo visto)
	function edge(rule: Rule, r: number): boolean {
		if (rule.on === 'change') {
			const now = vars.get(rule.var!) ?? null
			if (now === last.get(r)) return false
			last.set(r, now)
			return true
		}
		const now = truthy(evaluate(rule.cond!))
		const before = last.get(r)
		last.set(r, now)
		return now && before === false
	}

	// Reglas del tick en orden de arreglo y después hasta 4 pasadas de change/when (§9.2)
	function dispatch(triggered: (rule: Rule, r: number) => boolean) {
		i = 0
		rules.forEach((rule, r) => {
			if (triggered(rule, r)) fire(rule)
		})
		for (let pass = 0; pass < 4; pass++) {
			let any = false
			rules.forEach((rule, r) => {
				if ((rule.on === 'change' || rule.on === 'when') && edge(rule, r)) {
					any = true
					fire(rule)
				}
			})
			if (!any) break
		}
	}

	const api: Engine = {
		setVars(mode, v) {
			executed = 0
			serverVars(mode, v)
			dispatch(() => false)
		},
		event(name, v) {
			executed = 0
			if (v) serverVars('set', v)
			dispatch((rule) => rule.on === 'event' && rule.name === name)
		},
		button(n, state) {
			executed = 0
			const held = pressed.get(n)
			const on: string[] = []
			if (state === 'down') {
				if (held) return
				pressed.set(n, { at: t, long: false })
				on.push(`btn${n}.down`)
			} else {
				if (!held) return
				pressed.delete(n)
				on.push(`btn${n}.up`)
				if (!held.long && t - held.at < LONG_MS) on.push(`btn${n}.short`)
			}
			dispatch((rule) => on.includes(rule.on))
		},
		setOnline(next) {
			if (next === online) return
			executed = 0
			online = next
			dispatch((rule) => rule.on === (next ? 'connect' : 'disconnect'))
		},
		advance(elapsed) {
			executed = 0
			const step = Math.max(0, Math.floor(elapsed))
			t += step
			tick++
			i = 0
			for (const tl of timelines.values()) {
				if (!tl.playing) continue
				tl.pos += step
				if (tl.pos >= tl.def.dur) {
					if (tl.def.loop) tl.pos %= tl.def.dur
					else [tl.pos, tl.playing] = [tl.def.dur, false]
				}
				writeTimeline(tl)
			}
			const long: string[] = []
			for (const [n, held] of pressed)
				if (!held.long && t - held.at >= LONG_MS) {
					held.long = true
					long.push(`btn${n}.long`)
				}
			// los `after` vencidos, por vencimiento y luego por antigüedad (el orden del Map)
			for (const [id, after] of [...afters].filter(([, a]) => a.due <= t).sort((a, b) => a[1].due - b[1].due)) {
				if (afters.get(id) !== after) continue // cancelado o sustituido por uno anterior
				afters.delete(id)
				run(after.actions)
			}
			const due = new Set<number>()
			for (const [r, next] of everyNext) {
				if (t < next) continue
				due.add(r)
				const period = rules[r]!.ms!
				everyNext.set(r, next + period * (Math.floor((t - next) / period) + 1)) // sin acumular retrasos
			}
			dispatch((rule, r) => due.has(r) || rule.on === 'frame' || long.includes(rule.on))
		},
		render: () => {
			drawing = true
			const frame = compose({
				w: size()[0],
				h: size()[1],
				bg: template.screen?.bg ?? '#000000',
				layers: template.layers,
				zOverride: (id) => zOverrides.get(id),
				value,
				text,
				setI: (n) => (i = n),
				t,
				asset(id) {
					const found = assets.get(id)
					// un asset ausente suma un error (una vez por id)
					if (!found && !missing.has(id)) {
						missing.add(id)
						scope.errors++
					}
					return found
				},
			})
			drawing = false
			return frame
		},
		vars: () => Object.fromEntries(vars),
		lists: () => Object.fromEntries([...lists].map(([name, list]) => [name, [...list]])),
		order: () => sorted(template.layers.map((l) => l.id)).map((l) => l.id),
		state: () => ({
			type: 'state',
			tpl: { id: template.id, rev: templateRev(stripUi(template)) },
			vars: api.vars(),
			lists: api.lists(),
			z: Object.fromEntries(zOverrides),
			rot,
			brightness,
			fps: template.screen?.fps ?? 20,
			errors: scope.errors,
			uptime: Math.floor(t / 1000),
		}),
		takeSends() {
			const out = sends
			sends = []
			return out
		},
		takeAlerts() {
			const out = alerts
			alerts = []
			return out
		},
		setBaseBrightness(percent) {
			brightness = baseBrightness = clampPercent(percent)
		},
		persisted() {
			const written = new Set([...timelines.values()].flatMap((tl) => tl.def.tracks.map((tr) => tr.var)))
			return Object.fromEntries(
				(template.persist ?? []).filter((name) => !written.has(name) && vars.has(name)).map((n) => [n, vars.get(n)!]),
			)
		},
		get errors() {
			return scope.errors
		},
		get t() {
			return t
		},
		get rot() {
			return rot
		},
		get brightness() {
			return brightness
		},
		get baseBrightness() {
			return baseBrightness
		},
	}

	// ---------- Carga ----------
	for (const [id, msg] of Object.entries(options.assets ?? {})) {
		try {
			assets.set(id, decodeAsset(msg))
		} catch {
			scope.errors++
		}
	}
	// otro id: el flash de la anterior ya no cuenta (§8.2)
	const inherits = !options.previous || options.previous.tpl?.id === template.id
	for (const name of inherits ? (template.persist ?? []) : []) {
		if (!options.persisted || !Object.hasOwn(options.persisted, name)) continue
		const saved = options.persisted[name]!
		const initial = template.vars?.[name]
		// §10.5: solo si es del tipo del valor inicial (un inicial null admite cualquiera)
		if (initial === null || typeof saved === typeof initial) assign(name, saved)
	}
	if (options.previous && inherits) {
		const { vars: carried, lists: carriedLists } = options.previous
		for (const [name, v] of Object.entries(pruneValues(carried, template).values)) assign(name, v)
		for (const [name, v] of Object.entries(pruneValues(carriedLists ?? {}, template).values))
			if (lists.has(name))
				lists.set(
					name,
					lists.get(name)!.map((_, k) => toNumber(v[k] ?? 0)),
				)
	}
	for (const tl of timelines.values()) if (tl.playing) writeTimeline(tl)
	rules.forEach((rule, r) => {
		if (rule.on === 'every') everyNext.set(r, rule.ms!)
		if (rule.on === 'change' || rule.on === 'when') edge(rule, r) // la primera evaluación no dispara
	})
	dispatch((rule) => rule.on === 'start')
	return api
}

export interface PreviewOptions extends Pick<EngineOptions, 'assets' | 'rot' | 'now' | 'tzOffset' | 'deviceId'> {
	vars?: ServerVars | undefined
	t?: number | undefined // ms desde la carga; se simula a `screen.fps`
}

// Un fotograma suelto: carga, aplica `vars` como el servidor y avanza hasta `t`
export function renderPreview(template: TemplateV2, { vars, t = 0, ...options }: PreviewOptions = {}): Frame {
	const engine = createEngine(template, options)
	if (vars) engine.setVars('replace', vars)
	const target = clamp(Math.floor(t), 0, LIMITS.maxMs)
	// shortcut: como mucho 2000 ticks; con `t` muy grande los ticks se alargan y every/after pierden resolución
	const step = Math.max(Math.floor(1000 / (template.screen?.fps ?? 20)), Math.ceil(target / 2000))
	while (engine.t < target) engine.advance(Math.min(step, target - engine.t))
	return engine.render()
}

// RGB565 → RGBA para pintar en un canvas (`new ImageData(rgba, w, h)`) o codificar un PNG
export function toRGBA(pixels: Uint16Array): Uint8ClampedArray {
	const out = new Uint8ClampedArray(pixels.length * 4)
	for (let i = 0; i < pixels.length; i++) {
		const [r, g, b] = rgb888(pixels[i]!)
		out.set([r, g, b, 255], i * 4)
	}
	return out
}
