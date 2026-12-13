import { LIMITS } from '@atekos/shared/v2'
import type { RedisClientType as Redis } from 'redis'
import { z } from 'zod'
import { TooManyRequests } from '../../../../shared/errors'
import { hit } from '../../../../shared/rate-limit'
import type { Actor } from '../../../devices/domain/policy'
import type { DisplayAssetRepository, DisplayPreviewRenderer } from '../../domain/ports'
import { findV2, type DisplayDeps } from '../access'
import { invalid, issue } from './issues'
import { templateAssets } from './sync'
import { assertTemplate } from './template'
import { fitting, parseVars, templateLists } from './vars'

export const PREVIEWS_PER_MIN = 30

export const PreviewInput = z.strictObject({
	template: z.unknown().optional(),
	vars: z.unknown().optional(),
	t: z.number().int().min(0).max(LIMITS.maxMs).optional(),
	rot: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
	scale: z.number().int().min(1).max(4).optional(),
})

type Deps = Pick<DisplayDeps, 'repo'> & {
	assets: DisplayAssetRepository
	renderer: DisplayPreviewRenderer
	redis: Redis
}

// Lo que se vería tras guardar: la plantilla (la dada o la activa) con los assets y los valores de la pantalla, y
// `vars` mezclados encima (`null` = valor inicial). No guarda ni envía nada.
export class PreviewDisplay {
	constructor(private readonly deps: Deps) {}

	async execute(actor: Actor, hardwareId: string, body: unknown) {
		const { repo, assets, renderer, redis } = this.deps
		const d = await findV2(repo, actor, hardwareId)
		const r = PreviewInput.safeParse(body ?? {})
		if (!r.success)
			throw invalid(
				'invalid_preview',
				'Petición de vista previa inválida',
				r.error.issues.map((i) =>
					issue('bad_value', i.message, 'Se admite {template?, vars?, t?, rot?, scale?}', `/${i.path.join('/')}`),
				),
			)
		// aquí y no en la ruta: REST y MCP comparten el ritmo
		if (!(await hit(redis, 'preview', d.ownerId, 60, PREVIEWS_PER_MIN))) throw TooManyRequests()

		const { template: draft, vars: extra, ...opts } = r.data
		const template =
			draft === undefined
				? (await repo.listTemplatesV2(d.id)).find((t) => t.template.id === d.activeTemplateId)!.template
				: await assertTemplate(assets, d, draft)
		const lists = templateLists(template)
		const vars = fitting(
			{ ...d.values, ...(extra !== undefined && parseVars(extra, { lists })), ...d.constants },
			lists,
		)
		const used = await Promise.all(templateAssets(template).map((id) => assets.find(d.id, id)))
		return renderer.render({
			...opts,
			ownerId: d.ownerId,
			deviceId: d.hardwareId.toLowerCase(), // como lo dice la placa (§10.3)
			template,
			vars,
			assets: used.filter((a) => a !== null),
		})
	}
}
