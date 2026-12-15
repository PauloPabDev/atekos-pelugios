import { asc, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { displayActions as t, displays } from '../../../db/schema'
import type { DisplayActionRepository, StoredAction } from '../domain/ports'

const toAction = (r: typeof t.$inferSelect): StoredAction => ({
	id: r.id,
	position: r.position,
	on: r.on,
	name: r.name,
	enabled: r.enabled,
	method: r.method as StoredAction['method'],
	url: r.url,
	query: r.query ?? undefined,
	headers: r.headers ?? undefined,
	body: r.body ?? undefined,
	authType: r.authType,
	authName: r.authName ?? undefined,
	authSecretEnc: r.authSecretEnc ?? undefined,
	sign: r.sign,
	signSecretEnc: r.signSecretEnc ?? undefined,
	applyResponseVars: r.applyResponseVars,
})

export const makePgDisplayActionRepository = (db: NodePgDatabase): DisplayActionRepository => ({
	async list(displayId) {
		const rows = await db.select().from(t).where(eq(t.displayId, displayId)).orderBy(asc(t.position), asc(t.createdAt))
		return rows.map(toAction)
	},
	replace(displayId, actions) {
		return db.transaction(async (tx) => {
			// con la pantalla bloqueada, dos PUT a la vez no suman sus acciones
			await tx.select({ id: displays.id }).from(displays).where(eq(displays.id, displayId)).for('update')
			await tx.delete(t).where(eq(t.displayId, displayId))
			if (actions.length)
				await tx.insert(t).values(
					actions.map((a, position) => ({
						id: a.id,
						displayId,
						position,
						on: a.on,
						name: a.name,
						enabled: a.enabled,
						method: a.method,
						url: a.url,
						query: a.query ?? null,
						headers: a.headers ?? null,
						body: a.body ?? null,
						authType: a.authType,
						authName: a.authName ?? null,
						authSecretEnc: a.authSecretEnc ?? null,
						sign: a.sign,
						signSecretEnc: a.signSecretEnc ?? null,
						applyResponseVars: a.applyResponseVars,
					})),
				)
		})
	},
})
