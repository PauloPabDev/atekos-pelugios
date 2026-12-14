// Biblioteca de cada usuario (docs/comunidad/BIBLIOTECA-Y-GALERIA.md): plantillas con sus imágenes, sin pantalla.
// shortcut: la comunidad habla con Drizzle sin puerto ni repositorio propios; separarlos si aparece otro almacén.
import { and, count, desc, eq, ne, sum } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { DisplayHardwareId, type LibraryAsset, type LibraryDetail } from '@atekos/shared'
import { ID, TEMPLATE_ID, validateTemplate, type TemplateV2 } from '@atekos/shared/v2'
import { libraryTemplates as t, users } from '../../db/schema'
import { NotFound } from '../../shared/errors'
import type { Actor } from '../devices/domain/policy'
import { findV2 } from '../displays/application/access'
import { ASSET_QUOTA, toAssetInput } from '../displays/application/mdp2/assets'
import { invalid, quotaExceeded } from '../displays/application/mdp2/issues'
import { templateAssets } from '../displays/application/mdp2/sync'
import { assertDeviceAccepts, assertTemplate, MAX_TEMPLATES_PER_DISPLAY } from '../displays/application/mdp2/template'
import type { DisplayAssetRepository, DisplayOutbox, DisplayRepository } from '../displays/domain/ports'

export const LIBRARY_QUOTA = { count: 100, bytes: 20 * 1024 * 1024 }

type Deps = { db: NodePgDatabase; repo: DisplayRepository; assets: DisplayAssetRepository; outbox: DisplayOutbox }
type Assets = Record<string, LibraryAsset>
type Row = typeof t.$inferSelect

export const toItem = (r: Row): LibraryDetail => ({
	id: r.id,
	title: r.title,
	template: r.body,
	assets: r.assets,
	publicationId: r.publicationId,
	updatedAt: r.updatedAt.toISOString(),
})

/** La plantilla validada contra sus propias imágenes; la placa se comprueba al enviarla. */
export function checked(body: unknown, assets: Assets): TemplateV2 {
	const r = validateTemplate(body, { assets })
	if (!r.ok) throw invalid('invalid_template', 'Plantilla inválida', r.issues)
	return r.template
}

/** `base`, o `base-2`, `base-3`… hasta uno libre, sin pasar de lo que admite el patrón. */
export function freeName(base: string, taken: (id: string) => boolean, pattern: RegExp) {
	let id = base
	for (let n = 2; taken(id); n++) {
		const suffix = `-${n}`
		let head = base
		while (!pattern.test(head + suffix)) head = head.slice(0, -1)
		id = head + suffix
	}
	return id
}

const renameAssets = (template: TemplateV2, names: Map<string, string>): TemplateV2 => ({
	...template,
	layers: template.layers.map((l) => ({
		...l,
		items: l.items.map((e) => (e.type === 'image' ? { ...e, asset: names.get(e.asset) ?? e.asset } : e)),
	})),
})

export function makeLibrary({ db, repo, assets, outbox }: Deps) {
	const own = async (userId: string, id: string) => {
		const [row] = await db
			.select()
			.from(t)
			.where(and(eq(t.id, id), eq(t.ownerId, userId)))
		if (!row) throw NotFound('Plantilla')
		return row
	}

	// Con el dueño bloqueado, dos altas a la vez no se saltan el cupo.
	async function save(
		userId: string,
		values: { title: string; body: TemplateV2; assets: Assets; publicationId?: string },
		id?: string,
	) {
		const bytes = Buffer.byteLength(JSON.stringify([values.body, values.assets]))
		return db.transaction(async (tx) => {
			await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update')
			const [used] = await tx
				.select({ n: count(), bytes: sum(t.bytes).mapWith(Number) })
				.from(t)
				.where(and(eq(t.ownerId, userId), ...(id ? [ne(t.id, id)] : [])))
			if (used!.n >= LIBRARY_QUOTA.count)
				throw quotaExceeded(`Máximo ${LIBRARY_QUOTA.count} plantillas en la biblioteca`, 'Borra alguna')
			if ((used!.bytes ?? 0) + bytes > LIBRARY_QUOTA.bytes)
				throw quotaExceeded('Tu biblioteca pasaría de 20 MB', 'Borra alguna plantilla con imágenes', 413)
			const [row] = id
				? await tx
						.update(t)
						.set({ ...values, bytes, updatedAt: new Date() })
						.where(and(eq(t.id, id), eq(t.ownerId, userId)))
						.returning()
				: await tx
						.insert(t)
						.values({ ...values, bytes, ownerId: userId })
						.returning()
			if (!row) throw NotFound('Plantilla')
			return toItem(row)
		})
	}

	// Las imágenes que la plantilla usa, copiadas de una pantalla del usuario.
	async function fromDisplay(actor: Actor, deviceId: string, template: unknown): Promise<Assets> {
		const hardwareId = DisplayHardwareId.safeParse(deviceId)
		if (!hardwareId.success) throw NotFound('Pantalla')
		const d = await findV2(repo, actor, hardwareId.data)
		// si no tiene la forma esperada, `checked` lo explicará
		const shape = validateTemplate(template, {
			assets: Object.fromEntries((await assets.list(d.id)).map((a) => [a.id, a])),
		})
		if (!shape.ok) return {}
		const found = await Promise.all(templateAssets(shape.template).map((id) => assets.find(d.id, id)))
		return Object.fromEntries(found.flatMap((a) => (a ? [[a.id, { ...toAssetInput(a), bytes: a.bytes }]] : [])))
	}

	return {
		own,
		save,

		async list(userId: string) {
			const rows = await db.select().from(t).where(eq(t.ownerId, userId)).orderBy(desc(t.updatedAt))
			return rows.map((r) => ({ ...toItem(r), assets: undefined })) // las imágenes, solo en el detalle
		},

		async get(userId: string, id: string) {
			return toItem(await own(userId, id))
		},

		async create(actor: Actor & { kind: 'user' }, input: { title?: string; template: unknown; deviceId?: string }) {
			const copied = input.deviceId ? await fromDisplay(actor, input.deviceId, input.template) : {}
			const body = checked(input.template, copied)
			return save(actor.userId, { title: input.title ?? body.id, body, assets: copied })
		},

		async patch(userId: string, id: string, change: { title?: string; template?: unknown }) {
			const row = await own(userId, id)
			return save(
				userId,
				{
					title: change.title ?? row.title,
					body: change.template === undefined ? row.body : checked(change.template, row.assets),
					assets: row.assets,
				},
				id,
			)
		},

		async delete(userId: string, id: string) {
			await own(userId, id)
			await db.delete(t).where(eq(t.id, id))
		},

		// Copia la plantilla y sus imágenes a la pantalla sin pisar nada: lo que esté ocupado por otra cosa se renombra.
		// `itemOwner`: un invitado envía de SU biblioteca a la pantalla de `actor` (su dueño)
		async apply(
			actor: Actor & { kind: 'user' },
			id: string,
			deviceId: string,
			activate: boolean,
			itemOwner: string = actor.userId,
		) {
			const item = await own(itemOwner, id)
			const hardwareId = DisplayHardwareId.safeParse(deviceId)
			if (!hardwareId.success) throw NotFound('Pantalla')
			const d = await findV2(repo, actor, hardwareId.data)
			const templates = await repo.listTemplatesV2(d.id)
			const present = new Map((await assets.list(d.id)).map((a) => [a.id, a]))

			const names = new Map<string, string>()
			const uploads: [string, LibraryAsset][] = []
			for (const assetId of templateAssets(item.body)) {
				const asset = item.assets[assetId]
				if (!asset) continue // `assertTemplate` dirá cuál falta
				const name = freeName(
					assetId,
					(n) => (present.has(n) && present.get(n)!.hash !== asset.hash) || [...names.values()].includes(n),
					ID,
				)
				names.set(assetId, name)
				const same = present.get(name)
				if (!same || same.enabled === false) uploads.push([name, asset])
			}

			const templateId =
				templates.find((s) => s.libraryId === item.id)?.template.id ??
				freeName(item.body.id, (n) => templates.some((s) => s.template.id === n), TEMPLATE_ID)
			const template = { ...renameAssets(item.body, names), id: templateId }
			assertDeviceAccepts(d, template) // antes de subir nada

			for (const [name, { fmt, z, w, h, n, key, hash, data, bytes }] of uploads)
				await assets.put(
					d.ownerId,
					d.id,
					{
						id: name,
						fmt,
						z,
						w,
						h,
						n,
						...(key !== undefined && { key }),
						hash: hash!,
						bytes,
						data: Buffer.from(data, 'base64'),
					},
					ASSET_QUOTA,
				)
			const valid = await assertTemplate(assets, d, template)
			await repo.saveTemplateV2(d.id, valid, MAX_TEMPLATES_PER_DISPLAY, undefined, activate, item.id)
			await outbox.publish(d.id, { kind: 'resync' })
			return { deviceId: d.hardwareId, templateId }
		},
	}
}
export type Library = ReturnType<typeof makeLibrary>
