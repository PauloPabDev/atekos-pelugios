import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { displayTemplateDocs as t } from '../../../db/schema'
import type { DisplayDocsRepository } from '../domain/ports'

const key = (displayId: string, templateId: string) => and(eq(t.displayId, displayId), eq(t.templateId, templateId))

export const makePgDisplayDocsRepository = (db: NodePgDatabase): DisplayDocsRepository => ({
	async get(displayId, templateId) {
		const [row] = await db.select().from(t).where(key(displayId, templateId))
		return row ? { instructions: row.instructions, updatedAt: row.updatedAt.toISOString() } : null
	},
	async set(displayId, templateId, instructions) {
		if (!instructions.trim()) {
			await db.delete(t).where(key(displayId, templateId))
			return { updatedAt: null }
		}
		const [row] = await db
			.insert(t)
			.values({ displayId, templateId, instructions })
			.onConflictDoUpdate({ target: [t.displayId, t.templateId], set: { instructions, updatedAt: new Date() } })
			.returning({ updatedAt: t.updatedAt })
		return { updatedAt: row!.updatedAt.toISOString() }
	},
})
