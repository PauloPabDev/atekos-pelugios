import { LIMITS, validateVars, type TemplateV2, type ValidateOptions, type Vars } from '@atekos/shared/v2'
import type { Actor } from '../../../devices/domain/policy'
import type { DisplayRecord, Mdp2Info } from '../../domain/ports'
import { activeTemplateV2, findV2, type DisplayDeps } from '../access'
import { invalid } from './issues'

type Deps = Pick<DisplayDeps, 'repo' | 'outbox'>
type VarsOptions = { lists?: readonly string[]; limits?: ValidateOptions['limits'] }

export const templateLists = (t: TemplateV2) => Object.keys(t.lists ?? {})

/** `lists`: las que declara la plantilla, las únicas que admiten un arreglo. */
export function parseVars(json: unknown, opts: VarsOptions = {}): Vars {
	const r = validateVars(json, opts)
	if (!r.ok) throw invalid('invalid_vars', 'Variables inválidas', r.issues)
	// §18.6: lo que sobra de una lista se descarta; tampoco se guarda
	return Object.fromEntries(
		Object.entries(r.vars).map(([k, v]) => [k, Array.isArray(v) ? v.slice(0, LIMITS.listSize) : v]),
	)
}

// Un arreglo solo vale para una lista de la plantilla y un escalar, para lo que no lo es: lo guardado con otra
// plantilla no viaja ni estorba.
export const fitting = (vars: Vars, lists: readonly string[]): Vars =>
	Object.fromEntries(Object.entries(vars).filter(([k, v]) => v === null || Array.isArray(v) === lists.includes(k)))

/** Lo que recibe la pantalla: sus valores con las constantes encima (§18.8). */
export const deviceVars = (d: Pick<DisplayRecord, 'values' | 'constants'>, lists: readonly string[]) =>
	fitting({ ...d.values, ...d.constants }, lists)

/** Las opciones de validación de una pantalla: las listas de su plantilla activa y lo que admite la placa. */
export async function varsOptions(repo: Deps['repo'], d: DisplayRecord) {
	const info = d.info as Mdp2Info | null
	return { lists: templateLists(await activeTemplateV2(repo, d)), ...(info && { limits: info.limits }) }
}

const withoutNulls = (vars: Vars) => Object.fromEntries(Object.entries(vars).filter(([, v]) => v !== null))

export class SetVars {
	constructor(private readonly deps: Deps) {}

	// PUT reemplaza todo; PATCH mezcla. En ambos `null` borra (la pantalla vuelve al valor inicial).
	async execute(actor: Actor, hardwareId: string, body: unknown, mode: 'replace' | 'merge') {
		const d = await findV2(this.deps.repo, actor, hardwareId)
		const opts = await varsOptions(this.deps.repo, d)
		const vars = parseVars(body, opts)
		const after = await this.deps.repo.updateValues(d.id, (current) => {
			const next = withoutNulls(mode === 'replace' ? vars : { ...fitting(current, opts.lists), ...vars })
			// los topes se vuelven a comprobar sobre lo que recibirá la pantalla, con la fila bloqueada
			parseVars(deviceVars({ values: next, constants: d.constants }, opts.lists), opts)
			return next
		})
		const keys = mode === 'replace' ? null : Object.keys(vars)
		if (keys?.length !== 0) await this.deps.outbox.publish(d.id, { kind: 'vars', keys })
		return { vars: after.values }
	}
}
