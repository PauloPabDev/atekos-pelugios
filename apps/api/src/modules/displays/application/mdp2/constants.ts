import type { Actor } from '../../../devices/domain/policy'
import type { Constants } from '../../domain/ports'
import { findV2, type DisplayDeps } from '../access'
import { invalid, issue } from './issues'
import { deviceVars, parseVars, varsOptions } from './vars'

export const MAX_CONSTANTS = 32

const bad = (message: string, hint: string, path = '') =>
	invalid('invalid_constants', 'Constantes inválidas', [issue('bad_value', message, hint, path)])

export class GetConstants {
	constructor(private readonly deps: Pick<DisplayDeps, 'repo'>) {}

	async execute(actor: Actor, hardwareId: string) {
		return { constants: (await findV2(this.deps.repo, actor, hardwareId)).constants }
	}
}

// Sustituye el juego entero. Ni `vars` ni su borrado las tocan.
export class PutConstants {
	constructor(private readonly deps: Pick<DisplayDeps, 'repo' | 'outbox'>) {}

	async execute(actor: Actor, hardwareId: string, body: unknown) {
		const { repo, outbox } = this.deps
		const d = await findV2(repo, actor, hardwareId)
		const opts = await varsOptions(repo, d)
		// nombres, tamaños de texto y choques con listas: las mismas reglas que las variables
		const parsed = parseVars(body, opts)
		const entries = Object.entries(parsed)
		if (entries.length > MAX_CONSTANTS) throw bad(`Máximo ${MAX_CONSTANTS} constantes`, 'Quita alguna o usa variables')
		const wrong = entries.find(([, v]) => v === null || Array.isArray(v))
		if (wrong) throw bad('Solo números, textos o booleanos', 'Para quitar una constante, no la mandes', `/${wrong[0]}`)
		const constants = parsed as Constants
		parseVars(deviceVars({ values: d.values, constants }, opts.lists), opts) // lo que recibirá tiene que caber
		await repo.setConstants(d.id, constants)
		await outbox.publish(d.id, { kind: 'vars', keys: null }) // `replace`: una quitada vuelve a su valor inicial
		return { constants }
	}
}
