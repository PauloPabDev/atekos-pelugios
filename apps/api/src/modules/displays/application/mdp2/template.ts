import {
	LIMITS,
	canonicalJson,
	validateTemplate,
	type TemplateV2,
	type ValidateOptions,
	type ValidateResult,
} from '@atekos/shared/v2'
import type { Actor } from '../../../devices/domain/policy'
import type { DisplayAssetRepository, DisplayDocsRepository, DisplayRecord, Mdp2Info } from '../../domain/ports'
import { findV2, toDisplay, type DisplayDeps } from '../access'
import { withUsage } from './assets'
import { invalid } from './issues'

export const MAX_TEMPLATES_PER_DISPLAY = 100 // viven en el servidor: la placa guarda una

type Deps = Pick<DisplayDeps, 'repo' | 'presence' | 'outbox'> & {
	assets: DisplayAssetRepository
	docs: DisplayDocsRepository
}

// Lo que anunció su último hello; sin hello, nada que comprobar.
type DeviceCard = Pick<Mdp2Info, 'caps' | 'limits' | 'display'>
const deviceOptions = (info: DeviceCard | null): ValidateOptions =>
	info
		? {
				caps: info.caps,
				limits: info.limits,
				// lienzo nativo en vertical
				display: { w: Math.min(info.display.w, info.display.h), h: Math.max(info.display.w, info.display.h) },
			}
		: {}

/** Lo que la placa no puede cumplir; lo demás ya se validó al guardar. */
export function deviceIssues(template: TemplateV2, info: DeviceCard | null, assets?: ValidateOptions['assets']) {
	const r = validateTemplate(template, { ...deviceOptions(info), ...(assets && { assets }) })
	return r.ok ? [] : r.issues.filter((i) => i.code === 'unsupported_by_device' || i.code === 'budget_exceeded')
}

export function assertDeviceAccepts(d: DisplayRecord, template: TemplateV2) {
	const issues = deviceIssues(template, d.info as Mdp2Info | null)
	if (issues.length) throw invalid('invalid_template', 'La pantalla no puede cargar esa plantilla', issues)
}

// La plantilla se valida contra los assets que tiene la pantalla y contra lo que anunció su último hello.
async function check(assets: DisplayAssetRepository, d: DisplayRecord, body: unknown): Promise<ValidateResult> {
	// las desactivadas no llegan a la placa: para una plantilla es como si no estuvieran
	const own = Object.fromEntries((await assets.list(d.id)).filter((a) => a.enabled !== false).map((a) => [a.id, a]))
	return validateTemplate(body, { assets: own, ...deviceOptions(d.info as Mdp2Info | null) })
}

export async function toDetailV2(deps: Omit<Deps, 'outbox'>, d: DisplayRecord, prunedVars?: string[]) {
	const [templates, assets, online, docs] = await Promise.all([
		deps.repo.listTemplatesV2(d.id),
		deps.assets.list(d.id),
		deps.presence.isOnline(d.id),
		deps.docs.get(d.id, d.activeTemplateId),
	])
	const active = templates.find((t) => t.template.id === d.activeTemplateId)!
	return {
		...toDisplay(d, online),
		template: active.template,
		rev: active.rev,
		version: active.version,
		templates: templates.map(({ template, version, rev, enabled }) => ({ id: template.id, version, rev, enabled })),
		vars: d.values,
		constants: d.constants,
		assets: await withUsage(deps.repo, d, assets),
		info: d.info,
		// 2.4 (§9): la descripción corta viaja con la plantilla; las instrucciones largas, aparte
		docs: { short: (active.template.ui as { desc?: string } | undefined)?.desc ?? '', hasInstructions: !!docs },
		...(prunedVars && { prunedVars }),
	}
}

export class GetDisplayV2 {
	constructor(private readonly deps: Omit<Deps, 'outbox'>) {}

	async execute(actor: Actor, hardwareId: string) {
		return toDetailV2(this.deps, await findV2(this.deps.repo, actor, hardwareId))
	}
}

export class ValidateTemplateV2 {
	constructor(private readonly deps: Pick<Deps, 'repo' | 'assets'>) {}

	async execute(actor: Actor, hardwareId: string, body: unknown) {
		const r = await check(this.deps.assets, await findV2(this.deps.repo, actor, hardwareId), body)
		return r.ok ? { ok: true, issues: [], stats: r.stats } : { ok: false, issues: r.issues }
	}
}

export class SetTemplateEnabled {
	constructor(private readonly deps: Pick<Deps, 'repo'>) {}

	async execute(actor: Actor, hardwareId: string, templateId: string, enabled: boolean) {
		const d = await findV2(this.deps.repo, actor, hardwareId)
		await this.deps.repo.setTemplateEnabled(d.id, templateId, enabled)
		return { id: templateId, enabled }
	}
}

/** La plantilla validada, o 422/413 `invalid_template` con `issues`. */
export async function assertTemplate(assets: DisplayAssetRepository, d: DisplayRecord, body: unknown) {
	const r = await check(assets, d, body)
	if (r.ok) return r.template
	// validateTemplate ya comprobó la profundidad antes de medir: aquí canonicalJson no puede desbordar la pila
	const tooBig =
		r.issues[0]?.path === '' &&
		r.issues[0].code === 'limit' &&
		Buffer.byteLength(canonicalJson(body)) > LIMITS.templateBytes
	throw invalid('invalid_template', 'Plantilla inválida', r.issues, tooBig ? 413 : 422)
}

export class PutTemplateV2 {
	constructor(private readonly deps: Deps) {}

	// Valida, guarda (versión y rev los pone el servidor), activa (salvo `activate: false`) y avisa a la pantalla.
	async execute(actor: Actor, hardwareId: string, body: unknown, activate = true) {
		const d = await findV2(this.deps.repo, actor, hardwareId)
		const template = await assertTemplate(this.deps.assets, d, body)
		const display = await this.deps.repo.saveTemplateV2(d.id, template, MAX_TEMPLATES_PER_DISPLAY, undefined, activate)
		await this.deps.outbox.publish(d.id, { kind: 'resync' })
		// §8.4: lo que la plantilla nueva ya no declara se borró de los valores
		if (display.prunedVars.length) await this.deps.outbox.publish(d.id, { kind: 'vars', keys: null })
		return toDetailV2(this.deps, display, display.prunedVars)
	}
}
