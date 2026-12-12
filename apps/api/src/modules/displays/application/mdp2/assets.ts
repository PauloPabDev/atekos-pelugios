import { ID, LIMITS, decodeAsset, type AssetInput } from '@atekos/shared/v2'
import { rgb888 } from '@atekos/shared'
import { PNG } from 'pngjs'
import { NotFound } from '../../../../shared/errors'
import type { Actor } from '../../../devices/domain/policy'
import type { ConvertOptions, DisplayAssetRepository, ImageConverter, StoredAsset } from '../../domain/ports'
import { findV2, type DisplayDeps } from '../access'
import { invalid, issue, quotaExceeded } from './issues'

export const ASSET_QUOTA = { count: LIMITS.assets, displayBytes: LIMITS.assetBytes, userBytes: 20 * 1024 * 1024 }

type Deps = Pick<DisplayDeps, 'repo' | 'outbox'> & { assets: DisplayAssetRepository }

export class UploadAsset {
	constructor(private readonly deps: Deps & { converter: ImageConverter }) {}

	async execute(actor: Actor, hardwareId: string, assetId: string, file: Buffer, opts: ConvertOptions) {
		const { repo, assets, converter, outbox } = this.deps
		const d = await findV2(repo, actor, hardwareId)
		if (!ID.test(assetId))
			throw invalid('invalid_asset', 'Id de asset no válido', [
				issue('bad_id', `Id no válido «${assetId.slice(0, 40)}»`, `Debe cumplir ${ID.source}`),
			])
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

// Miniatura de lo que dibujará la pantalla: la tira de fotogramas en vertical. ≤ 65 536 píxeles.
export class PreviewAsset {
	constructor(private readonly deps: Pick<Deps, 'repo' | 'assets'>) {}

	async execute(actor: Actor, hardwareId: string, assetId: string) {
		const { w, h, n, rgb565, alpha } = decodeAsset(toAssetInput(await find(this.deps, actor, hardwareId, assetId)))
		const png = new PNG({ width: w, height: h * n })
		for (let i = 0; i < rgb565.length; i++) png.data.set([...rgb888(rgb565[i]!), alpha[i]!], i * 4)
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
