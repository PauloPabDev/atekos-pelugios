// Documentación de las plantillas (SPEC 2.4 §9): la descripción corta viaja en `ui.desc`; las instrucciones largas
// (Markdown, para personas e IA) se guardan aparte y nunca van a la placa.
import { deriveTemplateDocs, TemplateDocsInput, type TemplateDocsRecord } from '@atekos/shared/v2'
import { NotFound } from '../../../../shared/errors'
import type { Actor } from '../../../devices/domain/policy'
import type { DisplayDocsRepository } from '../../domain/ports'
import { findV2, type DisplayDeps } from '../access'
import { invalid, issue } from './issues'

type Deps = Pick<DisplayDeps, 'repo'> & { docs: DisplayDocsRepository }

async function templateOf(deps: Deps, actor: Actor, hardwareId: string, templateId?: string) {
	const d = await findV2(deps.repo, actor, hardwareId)
	const id = templateId ?? d.activeTemplateId
	const t = (await deps.repo.listTemplatesV2(d.id)).find((x) => x.template.id === id)
	if (!t) throw NotFound('Plantilla')
	return { d, template: t.template }
}

const record = (templateId: string, row: { instructions: string; updatedAt: string } | null): TemplateDocsRecord => ({
	templateId,
	instructions: row?.instructions ?? '',
	updatedAt: row?.updatedAt ?? null,
})

export class GetTemplateDocs {
	constructor(private readonly deps: Deps) {}

	async execute(actor: Actor, hardwareId: string, templateId: string) {
		const { d, template } = await templateOf(this.deps, actor, hardwareId, templateId)
		return record(template.id, await this.deps.docs.get(d.id, template.id))
	}
}

export class PutTemplateDocs {
	constructor(private readonly deps: Deps) {}

	// Vacío = quitarlas. Van ligadas al id de la plantilla: sobreviven a sus versiones.
	async execute(actor: Actor, hardwareId: string, templateId: string, body: unknown) {
		const r = TemplateDocsInput.safeParse(body)
		if (!r.success)
			throw invalid('invalid_docs', 'Instrucciones inválidas', [
				issue('limit', 'Se espera { instructions: texto de hasta 16 KB }', 'Acórtalo o resúmelo', '/instructions'),
			])
		const { d, template } = await templateOf(this.deps, actor, hardwareId, templateId)
		const { updatedAt } = await this.deps.docs.set(d.id, template.id, r.data.instructions)
		return { templateId: template.id, instructions: r.data.instructions.trim() ? r.data.instructions : '', updatedAt }
	}
}

// El resumen operativo de la plantilla activa (variables con ejemplo listo para mandar, eventos, botones…).
export class GetDisplayDocs {
	constructor(private readonly deps: Deps) {}

	async execute(actor: Actor, hardwareId: string) {
		const { d, template } = await templateOf(this.deps, actor, hardwareId)
		const row = await this.deps.docs.get(d.id, template.id)
		return { ...deriveTemplateDocs(template), ...(row && { instructions: row.instructions }) }
	}
}
