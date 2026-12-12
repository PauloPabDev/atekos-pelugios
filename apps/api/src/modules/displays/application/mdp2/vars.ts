import { validateVars, type Vars } from '@atekos/shared/v2'
import type { Actor } from '../../../devices/domain/policy'
import { findV2, type DisplayDeps } from '../access'
import { invalid } from './issues'

type Deps = Pick<DisplayDeps, 'repo' | 'outbox'>

export function parseVars(json: unknown): Vars {
	const r = validateVars(json)
	if (!r.ok) throw invalid('invalid_vars', 'Variables inválidas', r.issues)
	return r.vars
}

const withoutNulls = (vars: Vars) => Object.fromEntries(Object.entries(vars).filter(([, v]) => v !== null))

export class SetVars {
	constructor(private readonly deps: Deps) {}

	// PUT reemplaza todo; PATCH mezcla. En ambos `null` borra (la pantalla vuelve al valor inicial).
	async execute(actor: Actor, hardwareId: string, body: unknown, mode: 'replace' | 'merge') {
		const d = await findV2(this.deps.repo, actor, hardwareId)
		const vars = parseVars(body)
		const after = await this.deps.repo.updateValues(d.id, (current) =>
			// los topes se vuelven a comprobar sobre el resultado, con la fila bloqueada
			parseVars(withoutNulls(mode === 'replace' ? vars : { ...current, ...vars })),
		)
		const keys = mode === 'replace' ? null : Object.keys(vars)
		if (keys?.length !== 0) await this.deps.outbox.publish(d.id, { kind: 'vars', keys })
		return { vars: after.values }
	}
}
