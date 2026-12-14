// Plaza (docs/comunidad/PLAZA.md): por ahora solo administradores; las rutas lo exigen.
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { z } from 'zod'
import type { ChallengeInput, CollectionInput, Plaza } from '@atekos/shared'
import {
	challenges,
	collections,
	follows,
	publicationComments as comments,
	publications as p,
	users,
} from '../../db/schema'
import { NotFound } from '../../shared/errors'

const visible = and(eq(p.status, 'published'), eq(p.hidden, false))!
const LATEST = 30

export function makePlaza({ db }: { db: NodePgDatabase }) {
	const removed = (rows: unknown[], what: string) => {
		if (!rows.length) throw NotFound(what)
	}

	return {
		async get(userId: string): Promise<Plaza> {
			const [published, commented, open, creators, sets] = await Promise.all([
				db
					.select({ row: p, author: users.username })
					.from(p)
					.innerJoin(users, eq(users.id, p.ownerId))
					.where(visible)
					.orderBy(desc(p.createdAt))
					.limit(LATEST),
				db
					.select({ at: comments.createdAt, author: users.username, publicationId: p.id, title: p.title })
					.from(comments)
					.innerJoin(p, eq(p.id, comments.publicationId))
					.innerJoin(users, eq(users.id, comments.userId))
					.where(visible)
					.orderBy(desc(comments.createdAt))
					.limit(LATEST),
				db.select().from(challenges).orderBy(desc(challenges.endsAt)),
				db
					.select({
						id: users.id,
						username: users.username,
						templates: count(),
						likes: sql<number>`sum((select count(*) from publication_likes l where l.publication_id = ${p.id}))::int`,
						downloads: sql<number>`sum((select count(*) from publication_installs i where i.publication_id = ${p.id}))::int`,
						followed: sql<boolean>`exists(select 1 from follows f where f.user_id = ${userId} and f.author_id = ${users.id})`,
					})
					.from(p)
					.innerJoin(users, eq(users.id, p.ownerId))
					.where(visible)
					.groupBy(users.id)
					.orderBy(desc(count()))
					.limit(20),
				db.select().from(collections).orderBy(desc(collections.createdAt)),
			])

			const wanted = [...new Set(sets.flatMap((s) => s.publicationIds))]
			const titles = new Map(
				(wanted.length
					? await db
							.select({ id: p.id, title: p.title })
							.from(p)
							.where(and(visible, inArray(p.id, wanted)))
					: []
				).map((r) => [r.id, r.title]),
			)
			const entries = await Promise.all(
				open.map(async (c) => {
					const [r] = await db
						.select({ n: count() })
						.from(p)
						.where(and(visible, sql`${c.tag} = any(${p.tags})`))
					return r!.n
				}),
			)

			const activity = [
				...published.map(({ row, author }) => ({
					kind: row.remixOf ? ('remezcla' as const) : ('publicacion' as const),
					author,
					publicationId: row.id,
					title: row.title,
					at: row.createdAt.toISOString(),
				})),
				...commented.map((c) => ({ ...c, kind: 'comentario' as const, at: c.at.toISOString() })),
			]
				.sort((a, b) => b.at.localeCompare(a.at))
				.slice(0, LATEST)

			return {
				activity,
				challenges: open.map((c, i) => ({
					id: c.id,
					title: c.title,
					description: c.description,
					tag: c.tag,
					endsAt: c.endsAt.toISOString(),
					entries: entries[i]!,
				})),
				creators,
				collections: sets.map(({ id, title, description, publicationIds }) => ({
					id,
					title,
					description,
					items: publicationIds.flatMap((i) => (titles.has(i) ? [{ id: i, title: titles.get(i)! }] : [])),
				})),
			}
		},

		async createChallenge({ endsAt, ...c }: z.output<typeof ChallengeInput>) {
			await db.insert(challenges).values({ ...c, endsAt: new Date(endsAt) })
		},
		async deleteChallenge(id: string) {
			removed(await db.delete(challenges).where(eq(challenges.id, id)).returning(), 'Reto')
		},
		async createCollection(c: z.output<typeof CollectionInput>) {
			await db.insert(collections).values(c)
		},
		async deleteCollection(id: string) {
			removed(await db.delete(collections).where(eq(collections.id, id)).returning(), 'Colección')
		},
		async follow(userId: string, authorId: string, on: boolean) {
			const [author] = await db.select({ id: users.id }).from(users).where(eq(users.id, authorId))
			if (!author) throw NotFound('Usuario')
			if (on) await db.insert(follows).values({ userId, authorId }).onConflictDoNothing()
			else await db.delete(follows).where(and(eq(follows.userId, userId), eq(follows.authorId, authorId)))
		},
	}
}
