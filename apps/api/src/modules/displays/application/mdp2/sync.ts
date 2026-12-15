import { pruneValues, stripUi, type ClientMessage, type Element, type ServerMessage, type TemplateV2 } from '@atekos/shared/v2'
import type { DisplayAssetRepository, Mdp2Info, SyncProblem } from '../../domain/ports'
import type { DisplayDeps } from '../access'
import { toAssetInput } from './assets'
import { deviceIssues } from './template'
import { deviceVars, templateLists } from './vars'

export type Ack = Extract<ClientMessage, { type: 'ack' }>
export type AckMatch = { of: 'template'; rev: string } | { of: 'asset'; id: string }

/** La conexión con una pantalla, vista desde la sincronización. */
export interface DeviceLink {
	info: Pick<Mdp2Info, 'caps' | 'limits' | 'display'>
	// lo que la pantalla tiene guardado (hello.have), actualizado con cada ack
	tpl: { id: string; rev: string } | null
	assets: Record<string, string>
	send(msg: ServerMessage): void
	/** Envía y espera su ack. null si no llega a tiempo o se cierra la conexión. */
	request(msg: ServerMessage, match: AckMatch): Promise<Ack | null>
}

export const templateAssets = (t: TemplateV2) => [
	...new Set(t.layers.flatMap((l) => l.items).flatMap((e: Element) => (e.type === 'image' ? [e.asset] : []))),
]

/** Las listas que la placa entiende: una 2.0 no sabe de arreglos. */
export const deviceLists = (info: Pick<Mdp2Info, 'caps'>, template: TemplateV2) =>
	(info.caps.ext ?? 0) >= 1 ? templateLists(template) : []

// §10.2: plantilla si cambió → su ack → assets que falten → `vars replace`. Un `ack ok:false` se apunta y no bloquea;
// sin ack de la plantilla no se mandan variables ('timeout').
export async function syncDisplay(
	deps: Pick<DisplayDeps, 'repo'> & { assets: DisplayAssetRepository },
	displayId: string,
	link: DeviceLink,
): Promise<SyncProblem[] | 'timeout' | 'gone'> {
	const d = await deps.repo.findById(displayId)
	if (!d) return 'gone'
	const active = (await deps.repo.listTemplatesV2(d.id)).find((t) => t.template.id === d.activeTemplateId)!
	const { template, rev } = active
	const metas = new Map((await deps.assets.list(d.id)).filter((a) => a.enabled !== false).map((a) => [a.id, a]))
	const problems: SyncProblem[] = []
	let loaded = true

	if (link.tpl?.id !== template.id || link.tpl.rev !== rev) {
		const blocked = deviceIssues(template, link.info, Object.fromEntries(metas))
		if (blocked.length) {
			problems.push(...blocked.map(({ code, message }) => ({ code, message })))
			loaded = false
		} else {
			const ack = await link.request({ type: 'template', rev, template: stripUi(template) }, { of: 'template', rev })
			if (!ack) return 'timeout'
			if (ack.ok) link.tpl = { id: template.id, rev }
			else {
				problems.push({ code: ack.reason ?? 'bad_value', message: `La pantalla rechazó la plantilla ${template.id}` })
				loaded = false
			}
		}
	}

	if (loaded)
		for (const id of templateAssets(template)) {
			const meta = metas.get(id)
			if (meta && link.assets[id] === meta.hash) continue
			const asset = meta && (await deps.assets.find(d.id, id))
			if (!asset) {
				problems.push({ code: 'unknown_asset', message: `Falta el asset ${id}` })
				continue
			}
			const { fmt, z, w, h, n, key, hash } = asset
			const ack = await link.request(
				{
					type: 'asset',
					id,
					hash,
					fmt,
					z,
					w,
					h,
					n,
					...(key !== undefined && { key }),
					data: toAssetInput(asset).data,
				},
				{ of: 'asset', id },
			)
			if (ack?.ok) link.assets[id] = hash
			else problems.push({ code: ack?.reason ?? 'storage_failed', message: `La pantalla no guardó el asset ${id}` })
		}

	// frescos: lo escrito durante la sincronización ya va aquí
	const fresh = await deps.repo.findById(d.id)
	if (!fresh) return 'gone'
	link.send({ type: 'vars', mode: 'replace', // nunca valores que la plantilla no declara (§8.4); las constantes de la pantalla, sí
		v: deviceVars(
			{ values: pruneValues(fresh.values, template).values, constants: fresh.constants },
			deviceLists(link.info, template),
		) })
	return problems
}
