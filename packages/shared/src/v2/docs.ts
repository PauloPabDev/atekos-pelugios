// «Resumen operativo derivado» de una plantilla (SPEC 2.4 §9): lo que el panel y los LLM necesitan para usarla sin
// leer el JSON. Puro: solo mira la plantilla (la parte `ui` es opcional). La plantilla debe ser válida.
import { type Scalar, type TemplateV2, initialList } from './schemas'
import { allActions } from './validate'

export type DocVarType = 'number' | 'text' | 'bool' | 'color' | 'any'

export interface DocVar {
	name: string
	type: DocVarType // `ui.inputs[x].type` si lo hay; si no, el del valor inicial (`any` si es null)
	initial: Scalar
	persist: boolean
	label?: string
	desc?: string
	min?: number
	max?: number
	step?: number
	options?: Scalar[]
	example: Scalar // un valor listo para mandar con set_vars o curl (distinto del inicial cuando se puede)
}
export interface DocList {
	name: string
	size: number
	initial: number[]
	label?: string
	desc?: string
	example: number[]
}
export interface TemplateDocs {
	templateId: string
	title: string // ui.title o el id
	short: string // ui.desc o ''
	vars: DocVar[]
	lists: DocList[]
	listens: { event: string; label?: string }[] // reglas `on: event`; label = nombre del preset que lo manda
	sends: { event: string; fields: string[] }[] // acciones `send`
	buttons: { trigger: string; label?: string }[] // reglas btn*
	presets: NonNullable<NonNullable<TemplateV2['ui']>['presets']>
	brightness?: number // screen.brightness
}

const BUTTON = /^btn(1[0-5]|[0-9])\.(short|long|down|up)$/

function exampleFor(type: DocVarType, initial: Scalar, o: Pick<DocVar, 'min' | 'max' | 'step' | 'options'>): Scalar {
	if (o.options?.length) return o.options.find((x) => x !== initial) ?? o.options[0]!
	switch (type) {
		case 'number': {
			const base = typeof initial === 'number' ? initial : 0
			const next = Math.min(o.max ?? Infinity, Math.max(o.min ?? -Infinity, base + (o.step || 1)))
			return next !== base ? next : (o.min ?? base)
		}
		case 'bool':
			return initial !== true
		case 'color':
			return initial === '#ff0000' ? '#00ff00' : '#ff0000'
		case 'text':
			return initial === 'Hola' ? 'Adiós' : 'Hola'
		default:
			return 1
	}
}

export function deriveTemplateDocs(template: TemplateV2): TemplateDocs {
	const ui = template.ui ?? {}
	const inputs = ui.inputs ?? {}
	const persist = new Set(template.persist ?? [])

	const vars = Object.entries(template.vars ?? {}).map(([name, initial]): DocVar => {
		const input = inputs[name]
		const type: DocVarType =
			input && input.type !== 'list'
				? input.type
				: typeof initial === 'number'
					? 'number'
					: typeof initial === 'string'
						? 'text'
						: typeof initial === 'boolean'
							? 'bool'
							: 'any'
		const extra = {
			...(input?.min !== undefined && { min: input.min }),
			...(input?.max !== undefined && { max: input.max }),
			...(input?.step !== undefined && { step: input.step }),
			...(input?.options && { options: input.options }),
		}
		return {
			name,
			type,
			initial,
			persist: persist.has(name),
			...(input?.label !== undefined && { label: input.label }),
			...(input?.desc !== undefined && { desc: input.desc }),
			...extra,
			example: exampleFor(type, initial, extra),
		}
	})

	const lists = Object.entries(template.lists ?? {}).map(([name, def]): DocList => {
		const initial = initialList(def)
		const input = inputs[name]
		return {
			name,
			size: initial.length,
			initial,
			...(input?.label !== undefined && { label: input.label }),
			...(input?.desc !== undefined && { desc: input.desc }),
			example: initial.map((n, k) => (k === 0 ? n + 1 : n)),
		}
	})

	const presets = ui.presets ?? []
	const listens = new Map<string, { event: string; label?: string }>()
	const buttons = new Map<string, { trigger: string; label?: string }>()
	const sends = new Map<string, Set<string>>()
	const scan = (list: TemplateV2['rules'] & object) => {
		for (const rule of list) {
			if (rule.on === 'event' && rule.name && !listens.has(rule.name)) {
				const label = presets.find((p) => p.event === rule.name)?.name
				listens.set(rule.name, { event: rule.name, ...(label !== undefined && { label }) })
			} else if (BUTTON.test(rule.on) && !buttons.has(rule.on)) {
				const label = ui.buttons?.[rule.on]
				buttons.set(rule.on, { trigger: rule.on, ...(label !== undefined && { label }) })
			}
		}
	}
	scan(template.rules ?? [])
	const bodies = [...(template.rules ?? []).map((r) => r.do), ...Object.values(template.functions ?? {})]
	for (const body of bodies)
		for (const a of allActions(body))
			if ('send' in a) {
				const fields = sends.get(a.send) ?? new Set<string>()
				for (const k of Object.keys(a.data ?? {})) fields.add(k)
				sends.set(a.send, fields)
			}

	return {
		templateId: template.id,
		title: ui.title ?? template.id,
		short: ui.desc ?? '',
		vars,
		lists,
		listens: [...listens.values()],
		sends: [...sends].map(([event, fields]) => ({ event, fields: [...fields] })),
		buttons: [...buttons.values()],
		presets,
		...(template.screen?.brightness !== undefined && { brightness: template.screen.brightness }),
	}
}
