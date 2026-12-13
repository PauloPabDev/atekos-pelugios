// Lo que el panel deduce de una plantilla: su formulario, qué recibe y qué manda, y la réplica de lo que hay en la placa.
import { initialList, type Action, type Scalar, type TemplateV2, type VarsValue } from '@atekos/shared/v2'

export type Field = {
	name: string
	label: string
	type: 'number' | 'text' | 'bool' | 'color' | 'options' | 'numbers'
	min?: number | undefined
	max?: number | undefined
	step?: number | undefined
	options?: Scalar[] | undefined
}

const typeOfValue = (v: unknown): Field['type'] =>
	typeof v === 'number'
		? 'number'
		: typeof v === 'boolean'
			? 'bool'
			: typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
				? 'color'
				: 'text'

// Con ui.inputs, esos; si no, todas las variables y listas de la plantilla
export function formFields(t: TemplateV2): Field[] {
	const inputs = Object.entries(t.ui?.inputs ?? {})
	if (inputs.length)
		return inputs.map(([name, i]) => ({
			name,
			label: i.label ?? name,
			type: t.lists?.[name] ? 'numbers' : i.options?.length ? 'options' : i.type === 'list' ? 'text' : i.type,
			min: i.min,
			max: i.max,
			step: i.step,
			options: i.options,
		}))
	return [
		...Object.entries(t.vars ?? {}).map(([name, v]) => ({ name, label: name, type: typeOfValue(v) })),
		...Object.keys(t.lists ?? {}).map((name) => ({ name, label: name, type: 'numbers' as const })),
	]
}

// El valor que tiene ahora: el guardado en el servidor o el inicial de la plantilla
export function currentValue(t: TemplateV2, vars: Record<string, VarsValue>, name: string): VarsValue {
	if (Object.hasOwn(vars, name)) return vars[name]!
	const list = t.lists?.[name]
	return list ? initialList(list) : (t.vars?.[name] ?? null)
}

// Lo que enseña el control de un valor
export const fieldText = (v: VarsValue) => (Array.isArray(v) ? v.join(', ') : v === null ? '' : String(v))

export function parseInput(f: Field, raw: string): { value: VarsValue } | { error: string } {
	const number = (s: string) => (s.trim() === '' ? NaN : Number(s.trim().replace(',', '.')))
	if (f.type === 'bool') return { value: raw === 'true' }
	if (f.type === 'options') {
		const found = f.options!.find((o) => String(o) === raw)
		return found === undefined ? { error: `${f.label}: elige una opción.` } : { value: found }
	}
	if (f.type === 'numbers') {
		const list = raw.trim()
			? raw
					.split(/[;,\s]+/)
					.filter(Boolean)
					.map(Number)
			: []
		return list.every(Number.isFinite) ? { value: list } : { error: `${f.label}: números separados por comas.` }
	}
	if (f.type === 'number') {
		const n = number(raw)
		if (!Number.isFinite(n)) return { error: `${f.label}: no es un número.` }
		if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max))
			return { error: `${f.label}: fuera del rango ${f.min ?? '…'} a ${f.max ?? '…'}.` }
		return { value: n }
	}
	return { value: raw }
}

function* actions(list: readonly Action[]): Generator<Action> {
	for (const a of list) {
		yield a
		if ('then' in a) {
			yield* actions(a.then)
			yield* actions(a.else ?? [])
		} else if ('do' in a) yield* actions(a.do)
	}
}

export function capabilities(t: TemplateV2) {
	const rules = t.rules ?? []
	const all = [...rules.map((r) => r.do), ...Object.values(t.functions ?? {})].flatMap((l) => [...actions(l)])
	const unique = (list: string[]) => [...new Set(list)].sort()
	return {
		vars: Object.keys(t.vars ?? {}),
		lists: Object.keys(t.lists ?? {}),
		events: unique(rules.flatMap((r) => (r.on === 'event' && r.name ? [r.name] : []))),
		sends: unique(all.flatMap((a) => ('send' in a ? [a.send] : []))),
		buttons: unique(rules.flatMap((r) => (/^btn\d+\./.test(r.on) ? [r.on] : []))).map((on) => ({
			on,
			label: t.ui?.buttons?.[on],
		})),
	}
}

// La plantilla para dibujar el estado que informa la placa: sin lógica propia (las variables ya vienen hechas) y con
// el orden de capas que fijaron sus acciones
export function mirrorTemplate(t: TemplateV2, z: Record<string, number>): TemplateV2 {
	return {
		...t,
		rules: [],
		timelines: {},
		layers: t.layers.map((l) => (Object.hasOwn(z, l.id) ? { ...l, z: z[l.id]! } : l)),
	}
}
