import { ID, LIMITS, decodeAsset, type AssetInput } from '@atekos/shared/v2'
import { rgb888 } from '@atekos/shared'
import { PNG } from 'pngjs'
import { Conflict, NotFound } from '../../../../shared/errors'
import type { Actor } from '../../../devices/domain/policy'
import type { ConvertOptions, DisplayAssetRepository, ImageConverter, StoredAsset } from '../../domain/ports'
import { findV2, type DisplayDeps } from '../access'
import { invalid, issue, quotaExceeded } from './issues'
import { templateAssets } from './sync'

export const ASSET_QUOTA = { count: LIMITS.assets, displayBytes: LIMITS.assetBytes, userBytes: 20 * 1024 * 1024 }

type Deps = Pick<DisplayDeps, 'repo' | 'outbox'> & { assets: DisplayAssetRepository }

export class UploadAsset {
	constructor(private readonly deps: Deps & { converter: ImageConverter }) {}

	async execute(actor: Actor, hardwareId: string, assetId: string, file: Buffer, opts: ConvertOptions) {
		const { repo, assets, converter, outbox } = this.deps
		const d = await findV2(repo, actor, hardwareId)
		assertId(assetId)
		const encoded = await converter.convert(d.ownerId, file, opts)
		if (encoded.bytes > ASSET_QUOTA.displayBytes) throw quotaExceeded('El asset pasa de 1 MB', 'Redúcelo', 413)
		const { data, ...meta } = encoded
		const saved = await assets.put(
			d.ownerId,
			d.id,
			{ ...meta, id: assetId, data: Buffer.from(data, 'base64') },
			ASSET_QUOTA,
		)
		await outbox.publish(d.id, { kind: 'resync' }) // si la plantilla lo usa y cambió, llega ya
		return saved
	}
}

const assertId = (assetId: string) => {
	if (!ID.test(assetId))
		throw invalid('invalid_asset', 'Id de asset no válido', [
			issue('bad_id', `Id no válido «${assetId.slice(0, 40)}»`, `Debe cumplir ${ID.source}`),
		])
}

// Desactivar (deja de ir a la placa y de ocupar su cuota) o cambiar el id de una imagen.
export class UpdateAsset {
	constructor(private readonly deps: Deps) {}

	async execute(actor: Actor, hardwareId: string, assetId: string, change: { enabled?: boolean; id?: string }) {
		const { repo, assets, outbox } = this.deps
		const d = await findV2(repo, actor, hardwareId)
		const templates = await repo.listTemplatesV2(d.id)
		const users = templates.filter((t) => templateAssets(t.template).includes(assetId)).map((t) => t.template.id)
		const rename = change.id !== undefined && change.id !== assetId
		if (rename) {
			assertId(change.id!)
			if (users.length)
				throw Conflict(`La usan las plantillas ${users.join(', ')}: quítala de ellas antes de cambiarle el id`)
		}
		if (change.enabled === false && users.includes(d.activeTemplateId))
			throw Conflict('La plantilla activa usa esta imagen: envía otra antes de desactivarla')
		if (change.enabled !== undefined) {
			if (!(await assets.setEnabled(d.ownerId, d.id, assetId, change.enabled, ASSET_QUOTA))) throw NotFound('Asset')
		}
		if (rename && !(await assets.rename(d.id, assetId, change.id!))) throw NotFound('Asset')
		const id = change.id ?? assetId
		const meta = (await assets.list(d.id)).find((a) => a.id === id)
		if (!meta) throw NotFound('Asset')
		await outbox.publish(d.id, { kind: 'resync' })
		return meta
	}
}

export class ListAssets {
	constructor(private readonly deps: Pick<Deps, 'repo' | 'assets'>) {}

	async execute(actor: Actor, hardwareId: string) {
		return this.deps.assets.list((await findV2(this.deps.repo, actor, hardwareId)).id)
	}
}

export const toAssetInput = (a: StoredAsset): AssetInput => ({
	fmt: a.fmt,
	z: a.z,
	w: a.w,
	h: a.h,
	n: a.n,
	...(a.key !== undefined && { key: a.key }),
	data: a.data.toString('base64'),
	hash: a.hash,
})

async function find(deps: Pick<Deps, 'repo' | 'assets'>, actor: Actor, hardwareId: string, assetId: string) {
	const d = await findV2(deps.repo, actor, hardwareId)
	const a = await deps.assets.find(d.id, assetId)
	if (!a) throw NotFound('Asset')
	return a
}

export class GetAsset {
	constructor(private readonly deps: Pick<Deps, 'repo' | 'assets'>) {}

	async execute(actor: Actor, hardwareId: string, assetId: string) {
		const d = await findV2(this.deps.repo, actor, hardwareId)
		const meta = (await this.deps.assets.list(d.id)).find((a) => a.id === assetId)
		if (!meta) throw NotFound('Asset')
		return meta
	}
}

// Miniatura de lo que dibujará la pantalla: la tira de fotogramas en vertical, ≤ 65 536 píxeles. Con `zoom` se
// amplían las pequeñas (vecino más próximo, hasta ×8 o 256 px de lado) para poder mirar su pixel-art.
export class PreviewAsset {
	constructor(private readonly deps: Pick<Deps, 'repo' | 'assets'>) {}

	async execute(actor: Actor, hardwareId: string, assetId: string, zoom = false) {
		const { w, h, n, rgb565, alpha } = decodeAsset(toAssetInput(await find(this.deps, actor, hardwareId, assetId)))
		const s = zoom ? Math.max(1, Math.min(8, Math.floor(256 / Math.max(w, h * n)))) : 1
		const png = new PNG({ width: w * s, height: h * n * s })
		for (let y = 0; y < png.height; y++)
			for (let x = 0; x < png.width; x++) {
				const i = Math.floor(y / s) * w + Math.floor(x / s)
				png.data.set([...rgb888(rgb565[i]!), alpha[i]!], (y * png.width + x) * 4)
			}
		return PNG.sync.write(png)
	}
}

export class DeleteAsset {
	constructor(private readonly deps: Pick<Deps, 'repo' | 'assets'>) {}

	async execute(actor: Actor, hardwareId: string, assetId: string) {
		const d = await findV2(this.deps.repo, actor, hardwareId)
		if (!(await this.deps.assets.delete(d.id, assetId))) throw NotFound('Asset')
	}
}
