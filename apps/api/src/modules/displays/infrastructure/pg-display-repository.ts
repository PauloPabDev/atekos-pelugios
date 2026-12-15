import { and, asc, count, eq, ne, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { DisplayTemplate } from '@atekos/shared'
import { pruneValues, stripUi, templateRev, type TemplateV2 } from '@atekos/shared/v2'
import { apiTokens, displays, displayTemplates, users } from '../../../db/schema'
import { quotaExceeded } from '../application/mdp2/issues'
import { Conflict, NotFound, Unprocessable } from '../../../shared/errors'
import type { DisplayRecord, DisplayRepository, SavedDisplay } from '../domain/ports'

type Row = typeof displays.$inferSelect

// Sin secretHash: solo lo lee el enrolment (secretHash/setSecretHash)
const toRecord = (r: Row): DisplayRecord => ({
	id: r.id,
	ownerId: r.ownerId,
	hardwareId: r.hardwareId,
	name: r.name,
	protocol: r.protocol,
	activeTemplateId: r.activeTemplateId,
	values: r.values,
	constants: r.constants,
	info: r.info,
	lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
	createdAt: r.createdAt.toISOString(),
	updatedAt: r.updatedAt.toISOString(),
})

// Primera fila de un UPDATE … RETURNING. Sin fila, la pantalla se borró entre la lectura y la escritura.
async function one(q: Promise<Row[]>) {
	const [row] = await q
	if (!row) throw NotFound('Pantalla')
	return toRecord(row)
}

// §8.4: al activar una plantilla 2.x, los valores se quedan con lo que declara; devuelve la pantalla ya podada.
async function prune(tx: Pick<NodePgDatabase, 'update'>, d: DisplayRecord, template: TemplateV2): Promise<SavedDisplay> {
	const { values, pruned } = pruneValues(d.values, template)
	if (!pruned.length) return { ...d, prunedVars: [] }
	const [row] = await tx.update(displays).set({ values }).where(eq(displays.id, d.id)).returning()
	return { ...toRecord(row!), prunedVars: pruned }
}

const now = sql`clock_timestamp()`
const templateKey = (displayId: string, templateId: string) =>
	and(eq(displayTemplates.displayId, displayId), eq(displayTemplates.templateId, templateId))

// Bloquea la fila de la pantalla hasta el fin de la transacción: así setActive, deleteTemplate y delete se serializan
// (sin él, una activación concurrente con el borrado de esa plantilla podría dejar activa una plantilla inexistente).
async function lockDisplay(tx: Pick<NodePgDatabase, 'select'>, id: string) {
	const [d] = await tx
		.select({ active: displays.activeTemplateId })
		.from(displays)
		.where(eq(displays.id, id))
		.for('update')
	if (!d) throw NotFound('Pantalla')
	return d.active
}

export const makePgDisplayRepository = (db: NodePgDatabase): DisplayRepository => ({
	create(d, template, opts) {
		return db.transaction(async (tx) => {
			if (opts?.maxPerOwner !== undefined) {
				// con el dueño bloqueado, dos altas a la vez no se saltan la cuota
				await tx.select({ id: users.id }).from(users).where(eq(users.id, d.ownerId)).for('update')
				const [used] = await tx.select({ n: count() }).from(displays).where(eq(displays.ownerId, d.ownerId))
				if (used!.n >= opts.maxPerOwner)
					throw quotaExceeded(`Máximo ${opts.maxPerOwner} pantallas por usuario`, 'Borra una que no uses')
			}
			const [row] = await tx
				.insert(displays)
				.values({ ...d, activeTemplateId: template.id })
				.onConflictDoNothing({ target: displays.hardwareId })
				.returning()
			if (!row) return null
			await tx.insert(displayTemplates).values({
				displayId: row.id,
				templateId: template.id,
				...('version' in template ? { version: template.version } : { version: 1, rev: templateRev(template) }),
				body: template,
			})
			return toRecord(row)
		})
	},
	async findById(id) {
		const [row] = await db.select().from(displays).where(eq(displays.id, id))
		return row ? toRecord(row) : null
	},
	async findByHardwareId(hardwareId) {
		const [row] = await db.select().from(displays).where(eq(displays.hardwareId, hardwareId))
		return row ? toRecord(row) : null
	},
	async listByOwner(ownerId) {
		const rows = await db.select().from(displays).where(eq(displays.ownerId, ownerId)).orderBy(asc(displays.createdAt))
		return rows.map(toRecord)
	},
	async findTemplate(displayId, templateId) {
		const [row] = await db
			.select({ body: displayTemplates.body })
			.from(displayTemplates)
			.where(templateKey(displayId, templateId))
		return (row?.body as DisplayTemplate | undefined) ?? null
	},
	async listTemplates(displayId) {
		const rows = await db
			.select({ body: displayTemplates.body })
			.from(displayTemplates)
			.where(eq(displayTemplates.displayId, displayId))
			.orderBy(asc(displayTemplates.templateId))
		return rows.map((r) => r.body as DisplayTemplate)
	},
	async upsertTemplate(displayId, t) {
		const rows = await db
			.insert(displayTemplates)
			.values({ displayId, templateId: t.id, version: t.version, body: t })
			.onConflictDoUpdate({
				target: [displayTemplates.displayId, displayTemplates.templateId],
				set: { version: t.version, body: t, updatedAt: now },
				// Atómico: si no devuelve fila es que ya había una versión igual o mayor.
				setWhere: sql`${displayTemplates.version} < excluded.version`,
			})
			.returning({ id: displayTemplates.templateId })
		if (!rows.length)
			throw Conflict(`La plantilla ${t.id} ya existe con una versión igual o mayor`, 'version_not_incremented')
	},
	deleteTemplate(displayId, templateId) {
		return db.transaction(async (tx) => {
			if ((await lockDisplay(tx, displayId)) === templateId) throw Conflict('No se puede borrar la plantilla activa')
			const rows = await tx
				.delete(displayTemplates)
				.where(templateKey(displayId, templateId))
				.returning({ id: displayTemplates.templateId })
			if (!rows.length) throw NotFound('Plantilla')
		})
	},
	setActive(displayId, templateId) {
		return db.transaction(async (tx) => {
			await lockDisplay(tx, displayId)
			// Tras el bloqueo esta lectura ya ve un borrado concurrente de la plantilla (READ COMMITTED).
			const [t] = await tx
				.select({ body: displayTemplates.body, enabled: displayTemplates.enabled })
				.from(displayTemplates)
				.where(templateKey(displayId, templateId))
			if (!t) throw Unprocessable('template_not_found', `No existe la plantilla ${templateId}`)
			if (!t.enabled) throw Unprocessable('template_disabled', `La plantilla ${templateId} está desactivada`)
			const updated = await one(
				tx
					.update(displays)
					.set({ activeTemplateId: templateId, updatedAt: now })
					.where(eq(displays.id, displayId))
					.returning(),
			)
			const display =
				updated.protocol === 2 ? await prune(tx, updated, t.body as unknown as TemplateV2) : { ...updated, prunedVars: [] }
			return { display, template: t.body as DisplayTemplate }
		})
	},
	rename(id, name) {
		return one(db.update(displays).set({ name, updatedAt: now }).where(eq(displays.id, id)).returning())
	},
	replaceValues(id, values) {
		return one(db.update(displays).set({ values, updatedAt: now }).where(eq(displays.id, id)).returning())
	},
	async mergeValues(id, patch) {
		const merged = sql`${displays.values} || ${JSON.stringify(patch)}::jsonb`
		// El límite va en el WHERE: con escrituras concurrentes PG lo vuelve a evaluar sobre la última versión de la fila.
		const [row] = await db
			.update(displays)
			.set({ values: merged, updatedAt: now })
			.where(and(eq(displays.id, id), sql`(select count(*) from jsonb_object_keys(${merged})) <= 64`))
			.returning()
		// Sin fila: el merge pasaría de 64 claves (o la pantalla se borró justo ahora; el caso de uso ya comprobó que existía).
		if (!row) throw Unprocessable('invalid_data', 'máximo 64 variables')
		return toRecord(row)
	},
	async seen(id, info) {
		await db
			.update(displays)
			.set(info ? { lastSeenAt: now, info } : { lastSeenAt: now })
			.where(eq(displays.id, id))
	},
	delete(id) {
		return db.transaction(async (tx) => {
			// Con la fila bloqueada no se puede crear otro token ligado entre la lectura y el borrado.
			await lockDisplay(tx, id)
			const tokens = await tx.select({ hash: apiTokens.tokenHash }).from(apiTokens).where(eq(apiTokens.displayId, id))
			await tx.delete(displays).where(eq(displays.id, id))
			return tokens.map((t) => t.hash)
		})
	},

	setTemplateEnabled(displayId, templateId, enabled) {
		return db.transaction(async (tx) => {
			if ((await lockDisplay(tx, displayId)) === templateId && !enabled)
				throw Conflict('No se puede desactivar la plantilla activa: envía otra primero')
			const rows = await tx
				.update(displayTemplates)
				.set({ enabled })
				.where(templateKey(displayId, templateId))
				.returning({ id: displayTemplates.templateId })
			if (!rows.length) throw NotFound('Plantilla')
		})
	},
	async listTemplatesV2(displayId) {
		const rows = await db
			.select({
				body: displayTemplates.body,
				version: displayTemplates.version,
				rev: displayTemplates.rev,
				enabled: displayTemplates.enabled,
				libraryId: displayTemplates.libraryId,
			})
			.from(displayTemplates)
			.where(eq(displayTemplates.displayId, displayId))
			.orderBy(asc(displayTemplates.templateId))
		return rows.map(({ body, rev, ...r }) => ({ ...r, template: body as TemplateV2, rev: rev! }))
	},
	saveTemplateV2(displayId, template, max, ifVersion, activate = ifVersion === undefined, libraryId) {
		return db.transaction(async (tx) => {
			await lockDisplay(tx, displayId)
			if (ifVersion !== undefined) {
				const [current] = await tx
					.select({ version: displayTemplates.version })
					.from(displayTemplates)
					.where(templateKey(displayId, template.id))
				if (current?.version !== ifVersion)
					throw Conflict('La plantilla cambió mientras la editabas: vuelve a leerla y repite la edición')
			}
			const others = await tx
				.select({ n: count() })
				.from(displayTemplates)
				.where(and(eq(displayTemplates.displayId, displayId), ne(displayTemplates.templateId, template.id)))
			if (others[0]!.n >= max)
				throw quotaExceeded(`Máximo ${max} plantillas por pantalla`, 'Borra una que no uses o reutiliza su id')
			const rev = templateRev(stripUi(template)) // la de lo que recibe la pantalla, como en su `state`
			await tx
				.insert(displayTemplates)
				.values({ displayId, templateId: template.id, version: 1, rev, body: template, libraryId: libraryId ?? null })
				.onConflictDoUpdate({
					target: [displayTemplates.displayId, displayTemplates.templateId],
					set: {
						version: sql`${displayTemplates.version} + 1`,
						rev,
						body: template,
						libraryId: libraryId ?? null,
						updatedAt: now,
						...(activate && { enabled: true }),
					},
				})
			const saved = await one(
				tx
					.update(displays)
					.set({ ...(activate && { activeTemplateId: template.id }), updatedAt: now })
					.where(eq(displays.id, displayId))
					.returning(),
			)
			// la activa (recién activada o editada) poda; guardar otra sin activarla no toca nada
			return saved.activeTemplateId === template.id ? prune(tx, saved, template) : { ...saved, prunedVars: [] }
		})
	},
	async secretHash(id) {
		const [row] = await db.select({ h: displays.secretHash }).from(displays).where(eq(displays.id, id))
		return row?.h ?? null
	},
	async setSecretHash(id, hash) {
		await db.update(displays).set({ secretHash: hash }).where(eq(displays.id, id))
	},
	setConstants(id, constants) {
		return one(db.update(displays).set({ constants, updatedAt: now }).where(eq(displays.id, id)).returning())
	},
	updateValues(id, fn) {
		return db.transaction(async (tx) => {
			const [row] = await tx.select({ values: displays.values }).from(displays).where(eq(displays.id, id)).for('update')
			if (!row) throw NotFound('Pantalla')
			return one(
				tx
					.update(displays)
					.set({ values: fn(row.values), updatedAt: now })
					.where(eq(displays.id, id))
					.returning(),
			)
		})
	},
})
