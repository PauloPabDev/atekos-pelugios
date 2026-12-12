import { and, asc, count, eq, not, sql, sum } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { displayAssets, displays, users } from '../../../db/schema'
import { quotaExceeded } from '../application/mdp2/issues'
import type { AssetMeta, DisplayAssetRepository } from '../domain/ports'

const t = displayAssets
const metaCols = {
	id: t.assetId,
	hash: t.hash,
	fmt: t.fmt,
	z: t.z,
	w: t.w,
	h: t.h,
	n: t.n,
	key: t.key,
	bytes: t.bytes,
	updatedAt: t.updatedAt,
}
type Row = Omit<AssetMeta, 'key' | 'updatedAt'> & { key: string | null; updatedAt: Date }
const toMeta = ({ key, updatedAt, ...r }: Row): AssetMeta => ({
	...r,
	...(key !== null && { key }),
	updatedAt: updatedAt.toISOString(),
})
const one = (displayId: string, assetId: string) => and(eq(t.displayId, displayId), eq(t.assetId, assetId))

export const makePgDisplayAssetRepository = (db: NodePgDatabase): DisplayAssetRepository => ({
	async list(displayId) {
		const rows = await db.select(metaCols).from(t).where(eq(t.displayId, displayId)).orderBy(asc(t.assetId))
		return rows.map(toMeta)
	},
	async find(displayId, assetId) {
		const [row] = await db
			.select({ ...metaCols, data: t.data })
			.from(t)
			.where(one(displayId, assetId))
		return row ? { ...toMeta(row), data: row.data } : null
	},
	put(ownerId, displayId, asset, quota) {
		return db.transaction(async (tx) => {
			// con el dueño bloqueado, dos subidas a la vez no se saltan las cuotas
			await tx.select({ id: users.id }).from(users).where(eq(users.id, ownerId)).for('update')
			// lo que ya ocupa, sin contar el que se sustituye
			const used = (where: ReturnType<typeof eq>) =>
				tx
					.select({ n: count(), bytes: sum(t.bytes).mapWith(Number) })
					.from(t)
					.innerJoin(displays, eq(displays.id, t.displayId))
					.where(and(where, not(one(displayId, asset.id)!)))
					.then((r) => r[0]!)
			const here = await used(eq(t.displayId, displayId))
			if (here.n >= quota.count) throw quotaExceeded(`Máximo ${quota.count} assets por pantalla`, 'Borra alguno')
			if ((here.bytes ?? 0) + asset.bytes > quota.displayBytes)
				throw quotaExceeded('Los assets de la pantalla pasarían de 1 MB', 'Borra o reduce imágenes', 413)
			const all = await used(eq(displays.ownerId, ownerId))
			if ((all.bytes ?? 0) + asset.bytes > quota.userBytes)
				throw quotaExceeded('Tus assets pasarían de 20 MB', 'Borra imágenes de tus pantallas', 413)
			const { id, key, ...values } = asset
			const set = { ...values, key: key ?? null, updatedAt: sql`clock_timestamp()` }
			const [row] = await tx
				.insert(t)
				.values({ displayId, assetId: id, ...set })
				.onConflictDoUpdate({ target: [t.displayId, t.assetId], set })
				.returning(metaCols)
			return toMeta(row!)
		})
	},
	async delete(displayId, assetId) {
		const rows = await db.delete(t).where(one(displayId, assetId)).returning({ id: t.assetId })
		return rows.length > 0
	},
})
