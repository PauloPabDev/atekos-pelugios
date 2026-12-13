import { NotFound } from '../../../shared/errors'
import type { Actor } from '../../devices/domain/policy'
import { findAdmin, type DisplayDeps } from './access'

// El historial de plantillas guardadas, de los dos protocolos.
export class ListTemplates {
	constructor(private readonly deps: Pick<DisplayDeps, 'repo'>) {}

	async execute(actor: Actor, hardwareId: string) {
		const d = await findAdmin(this.deps.repo, actor, hardwareId)
		return this.deps.repo.listTemplates(d.id)
	}

	async one(actor: Actor, hardwareId: string, templateId: string) {
		const d = await findAdmin(this.deps.repo, actor, hardwareId)
		const t = await this.deps.repo.findTemplate(d.id, templateId)
		if (!t) throw NotFound('Plantilla')
		return t
	}
}
