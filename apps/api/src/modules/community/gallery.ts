// Galería pública (docs/comunidad/BIBLIOTECA-Y-GALERIA.md)
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { z } from 'zod'
import type { GalleryQuery, Publication, PublicationDetail, PublishInput } from '@atekos/shared'
import { templateRev } from '@atekos/shared/v2'
import type { Env } from '../../config/env'
import {
	libraryTemplates,
	publicationComments as comments,
	publicationInstalls as installs,
	publicationLikes as likes,
	publicationReports as reports,
	publications as p,
	users,
} from '../../db/schema'
import { NotFound, Unprocessable } from '../../shared/errors'
import { SKILL_NAMES } from '../../mcp/skills'
import { toItem, type Library } from './library'

export const PAGE = 24

type Deps = { db: NodePgDatabase; library: Library; env: Pick<Env, 'ADMIN_USER_IDS'> }

const likeCount = sql<number>`(select count(*)::int from publication_likes l where l.publication_id = ${p.id})`
const downloadCount = sql<number>`(select count(*)::int from publication_installs i where i.publication_id = ${p.id})`
// pantallas que la tienen activa ahora mismo, salida de la biblioteca de alguien
const useCount = sql<number>`(select count(distinct d.id)::int from displays d
	join display_templates dt on dt.display_id = d.id and dt.template_id = d.active_template_id
	join library_templates lt on lt.id = dt.library_id where lt.publication_id = ${p.id})`

// Sin tildes ni mayúsculas. shortcut: LIKE sin índice; pasar a texto completo o pg_trgm con miles de publicaciones.
const plain = (s: SQL | string) => sql`translate(lower(${s}), 'áéíóúüñ', 'aeiouun')`
const matches = (word: string) =>
	sql`${plain(sql`concat_ws(' ', ${p.title}, ${p.description}, array_to_string(${p.tags}, ' '), ${users.username})`)}
		like '%' || ${plain(word.replace(/[\\%_]/g, '\\$&'))} || '%'`

export function makeGallery({ db, library, env }: Deps) {
	const isAdmin = (userId: string | null) => !!userId && env.ADMIN_USER_IDS.has(userId)
	const visible = and(eq(p.status, 'published'), eq(p.hidden, false))!
	// Publica directo quien es administrador o ya tiene alguna publicación aprobada (docs/comunidad/BIBLIOTECA-Y-GALERIA.md)
	const trusted = async (tx: Pick<NodePgDatabase, 'select'>, userId: string) => {
		if (isAdmin(userId)) return true
		const [one] = await tx
			.select({ id: p.id })
			.from(p)
			.where(and(eq(p.ownerId, userId), eq(p.status, 'published')))
			.limit(1)
		return !!one
	}

	const columns = (userId: string | null) => ({
		row: p,
		author: users.username,
		likes: likeCount,
		downloads: downloadCount,
		inUse: useCount,
		liked: userId
			? sql<boolean>`exists(select 1 from publication_likes l where l.publication_id = ${p.id} and l.user_id = ${userId})`
			: sql<boolean>`false`,
	})
	type Found = {
		row: typeof p.$inferSelect
		author: string
		likes: number
		downloads: number
		inUse: number
		liked: boolean
	}
	const toPublication = ({ row, ...counts }: Found, userId: string | null): Publication => ({
		id: row.id,
		title: row.title,
		description: row.description,
		tags: row.tags,
		authorId: row.ownerId,
		template: row.template,
		hasAssets: Object.keys(row.assets).length > 0,
		version: row.version,
		status: row.status,
		hidden: row.hidden,
		official: isAdmin(row.ownerId),
		mine: row.ownerId === userId,
		updatedAt: row.updatedAt.toISOString(),
		...counts,
	})
	const select = (userId: string | null) =>
		db.select(columns(userId)).from(p).innerJoin(users, eq(users.id, p.ownerId)).$dynamic()

	// Lo que no está publicado solo lo ven su autor y los administradores: para el resto no existe.
	async function find(userId: string | null, id: string) {
		const [found] = await select(userId).where(eq(p.id, id))
		if (!found) throw NotFound('Publicación')
		const shown = found.row.status === 'published' && !found.row.hidden
		if (!shown && found.row.ownerId !== userId && !isAdmin(userId)) throw NotFound('Publicación')
		return found
	}

	return {
		isAdmin,

		async list(userId: string | null, q: z.output<typeof GalleryQuery>) {
			const mine = q.mine === 'true' && userId
			const liked = q.liked === 'true' && userId
			const where = [
				mine ? eq(p.ownerId, userId) : visible,
				...(liked
					? [sql`exists(select 1 from publication_likes l where l.publication_id = ${p.id} and l.user_id = ${userId})`]
					: []),
				...(q.tag ? [sql`${q.tag} = any(${p.tags})`] : []),
				...(q.author ? [eq(users.username, q.author)] : []),
				...q.q.split(/\s+/).filter(Boolean).map(matches),
			]
			const order = { recientes: [], likes: [desc(likeCount)], descargas: [desc(downloadCount)], uso: [desc(useCount)] }
			const rows = await select(userId)
				.where(and(...where))
				.orderBy(...order[q.sort], desc(p.updatedAt), asc(p.id))
				.limit(PAGE)
				.offset(q.offset)
			return rows.map((r) => toPublication(r, userId))
		},

		async get(userId: string | null, id: string): Promise<PublicationDetail> {
			const found = await find(userId, id)
			const { row } = found
			const [thread, origin] = await Promise.all([
				db
					.select({ c: comments, author: users.username })
					.from(comments)
					.innerJoin(users, eq(users.id, comments.userId))
					.where(eq(comments.publicationId, id))
					.orderBy(asc(comments.createdAt))
					.limit(200),
				row.remixOf
					? db
							.select({ id: p.id, title: p.title, author: users.username })
							.from(p)
							.innerJoin(users, eq(users.id, p.ownerId))
							.where(and(eq(p.id, row.remixOf), visible))
					: [],
			])
			return {
				...toPublication(found, userId),
				howto: row.howto,
				githubUrl: row.githubUrl,
				skill: row.skill,
				assets: row.assets,
				remixOf: origin[0] ?? null,
				comments: thread.map(({ c, author }) => ({
					id: c.id,
					author,
					body: c.body,
					createdAt: c.createdAt.toISOString(),
					canDelete: c.userId === userId || isAdmin(userId),
				})),
			}
		},

		// Desde una plantilla de la biblioteca: actualiza la publicación propia o crea una (remezcla si venía de otra).
		async publish(userId: string, input: z.output<typeof PublishInput>) {
			const item = await library.own(userId, input.libraryId)
			if (input.skill && !(SKILL_NAMES as string[]).includes(input.skill))
				throw Unprocessable('unknown_skill', `No existe la guía ${input.skill}`)
			const [source] = item.publicationId ? await db.select().from(p).where(eq(p.id, item.publicationId)) : []
			const update = source?.ownerId === userId ? source : undefined
			if (source && !update && templateRev(source.template) === templateRev(item.body))
				throw Unprocessable('nothing_changed', 'Es igual que la original: cámbiala antes de publicar tu remezcla')

			const values = {
				title: input.title,
				description: input.description,
				howto: input.howto,
				tags: [...new Set(input.tags)],
				githubUrl: input.githubUrl ?? null,
				skill: input.skill ?? null,
				template: item.body,
				assets: item.assets,
			}
			const id = await db.transaction(async (tx) => {
				const [row] = update
					? await tx
							.update(p)
							// una ocultada por moderación vuelve a la cola, no se publica sola
							.set({
								...values,
								version: sql`${p.version} + 1`,
								updatedAt: new Date(),
								...(update.status === 'hidden' && { status: 'pending' as const }),
							})
							.where(eq(p.id, update.id))
							.returning({ id: p.id })
					: await tx
							.insert(p)
							// La primera de cada cuenta pasa por revisión; aprobada una, las siguientes salen directas
							.values({
								...values,
								ownerId: userId,
								status: (await trusted(tx, userId)) ? 'published' : 'pending',
								remixOf: source?.id ?? null,
							})
							.returning({ id: p.id })
				await tx.update(libraryTemplates).set({ publicationId: row!.id }).where(eq(libraryTemplates.id, item.id))
				return row!.id
			})
			return this.get(userId, id)
		},

		async setHidden(userId: string, id: string, hidden: boolean) {
			const rows = await db
				.update(p)
				.set({ hidden })
				.where(and(eq(p.id, id), eq(p.ownerId, userId)))
				.returning({ id: p.id })
			if (!rows.length) throw NotFound('Publicación')
		},

		async delete(userId: string, id: string) {
			const rows = await db
				.delete(p)
				.where(and(eq(p.id, id), ...(isAdmin(userId) ? [] : [eq(p.ownerId, userId)])))
				.returning({ id: p.id })
			if (!rows.length) throw NotFound('Publicación')
		},

		// Copia a la biblioteca. Repetirlo devuelve la que ya tenía, sin pisar sus cambios.
		async install(userId: string, id: string) {
			const { row, author } = await find(userId, id)
			const [existing] = await db
				.select()
				.from(libraryTemplates)
				.where(and(eq(libraryTemplates.ownerId, userId), eq(libraryTemplates.publicationId, id)))
				.limit(1)
			const item = existing
				? toItem(existing)
				: await library.save(userId, {
						title: row.ownerId === userId ? row.title : `${row.title} (de ${author})`.slice(0, 60),
						body: row.template,
						assets: row.assets,
						publicationId: id,
					})
			if (row.ownerId !== userId) await db.insert(installs).values({ publicationId: id, userId }).onConflictDoNothing()
			return item
		},

		async like(userId: string, id: string, on: boolean) {
			await find(userId, id)
			if (on) await db.insert(likes).values({ publicationId: id, userId }).onConflictDoNothing()
			else await db.delete(likes).where(and(eq(likes.publicationId, id), eq(likes.userId, userId)))
		},

		async comment(userId: string, id: string, body: string) {
			await find(userId, id)
			await db.insert(comments).values({ publicationId: id, userId, body })
		},

		async deleteComment(userId: string, id: string, commentId: string) {
			const rows = await db
				.delete(comments)
				.where(
					and(
						eq(comments.id, commentId),
						eq(comments.publicationId, id),
						...(isAdmin(userId) ? [] : [eq(comments.userId, userId)]),
					),
				)
				.returning({ id: comments.id })
			if (!rows.length) throw NotFound('Comentario')
		},

		async report(userId: string, id: string, reason: string) {
			await find(userId, id)
			await db
				.insert(reports)
				.values({ publicationId: id, userId, reason })
				.onConflictDoUpdate({ target: [reports.publicationId, reports.userId], set: { reason, resolved: false } })
		},

		// ---------- Moderación (solo administradores: lo exige la ruta) ----------
		async review(userId: string) {
			const [pending, open] = await Promise.all([
				select(userId).where(eq(p.status, 'pending')).orderBy(asc(p.updatedAt)),
				db
					.select({
						id: reports.id,
						publicationId: p.id,
						title: p.title,
						author: users.username,
						reason: reports.reason,
					})
					.from(reports)
					.innerJoin(p, eq(p.id, reports.publicationId))
					.innerJoin(users, eq(users.id, p.ownerId))
					.where(eq(reports.resolved, false))
					.orderBy(asc(reports.createdAt)),
			])
			return { pending: pending.map((r) => toPublication(r, userId)), reports: open }
		},

		async setStatus(id: string, status: 'published' | 'hidden') {
			const rows = await db.update(p).set({ status }).where(eq(p.id, id)).returning({ id: p.id })
			if (!rows.length) throw NotFound('Publicación')
		},

		async resolveReport(id: string) {
			const rows = await db
				.update(reports)
				.set({ resolved: true })
				.where(eq(reports.id, id))
				.returning({ id: reports.id })
			if (!rows.length) throw NotFound('Reporte')
		},
	}
}
