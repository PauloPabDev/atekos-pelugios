import { and, asc, eq, notInArray } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { displays, displayWebhooks as t } from '../../../db/schema'
import type { DisplayWebhookRepository } from '../domain/ports'

export const makePgDisplayWebhookRepository = (db: NodePgDatabase): DisplayWebhookRepository => ({
	list: (displayId) =>
		db
			.select({ id: t.id, event: t.event, url: t.url, secretEnc: t.secretEnc })
			.from(t)
			.where(eq(t.displayId, displayId))
			.orderBy(asc(t.event), asc(t.url)),
	replace(displayId, keep, added) {
		return db.transaction(async (tx) => {
			// con la pantalla bloqueada, dos PUT a la vez no suman sus webhooks
			await tx.select({ id: displays.id }).from(displays).where(eq(displays.id, displayId)).for('update')
			await tx.delete(t).where(and(eq(t.displayId, displayId), notInArray(t.id, keep)))
			if (added.length) await tx.insert(t).values(added.map((w) => ({ ...w, displayId })))
		})
	},
})
