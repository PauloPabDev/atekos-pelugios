// «Mis datos»: descargar todo lo de una cuenta y borrarla (docs/comunidad/BIBLIOTECA-Y-GALERIA.md).
// shortcut: como la comunidad, habla con Drizzle sin repositorio propio.
import { eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { Db } from 'mongodb'
import type { RedisClientType as Redis } from 'redis'
import {
	apiTokens,
	devices,
	displays,
	libraryTemplates,
	publicationComments,
	publicationInstalls,
	publicationLikes,
	publications,
	users,
} from '../../../db/schema'
import { verifyPassword } from '../../../shared/crypto'
import { NotFound, Unprocessable } from '../../../shared/errors'

type Deps = {
	db: NodePgDatabase
	mongo: Db
	redis: Redis
	/** Los mismos casos de uso que DELETE /displays/:id y /devices/:id: cierran sockets y limpian cachés. */
	deleteDisplay: { execute(actor: { kind: 'user'; userId: string }, hardwareId: string): Promise<void> }
	deleteDevice: { execute(actor: { kind: 'user'; userId: string }, deviceId: string): Promise<void> }
}

export function makeAccount({ db, mongo, redis, deleteDisplay, deleteDevice }: Deps) {
	const user = async (userId: string) => {
		const [row] = await db.select().from(users).where(eq(users.id, userId))
		if (!row) throw NotFound('Cuenta')
		return row
	}

	return {
		/** Todo lo que la cuenta ha guardado, en un JSON legible. Nunca la contraseña ni los secretos de tokens. */
		async export(userId: string) {
			const me = await user(userId)
			const [myDevices, myDisplays, library, pubs, comments, likes, installs, tokens] = await Promise.all([
				db.select().from(devices).where(eq(devices.ownerId, userId)),
				db
					.select({
						hardwareId: displays.hardwareId,
						name: displays.name,
						activeTemplateId: displays.activeTemplateId,
						values: displays.values,
						constants: displays.constants,
						createdAt: displays.createdAt,
					})
					.from(displays)
					.where(eq(displays.ownerId, userId)),
				db
					.select({
						id: libraryTemplates.id,
						title: libraryTemplates.title,
						template: libraryTemplates.body,
						publicationId: libraryTemplates.publicationId,
						updatedAt: libraryTemplates.updatedAt,
					})
					.from(libraryTemplates)
					.where(eq(libraryTemplates.ownerId, userId)),
				db
					.select({
						id: publications.id,
						title: publications.title,
						description: publications.description,
						howto: publications.howto,
						tags: publications.tags,
						githubUrl: publications.githubUrl,
						skill: publications.skill,
						status: publications.status,
						hidden: publications.hidden,
						version: publications.version,
						remixOf: publications.remixOf,
						template: publications.template,
						updatedAt: publications.updatedAt,
					})
					.from(publications)
					.where(eq(publications.ownerId, userId)),
				db
					.select({
						publicationId: publicationComments.publicationId,
						body: publicationComments.body,
						createdAt: publicationComments.createdAt,
					})
					.from(publicationComments)
					.where(eq(publicationComments.userId, userId)),
				db
					.select({ publicationId: publicationLikes.publicationId })
					.from(publicationLikes)
					.where(eq(publicationLikes.userId, userId)),
				db
					.select({ publicationId: publicationInstalls.publicationId, createdAt: publicationInstalls.createdAt })
					.from(publicationInstalls)
					.where(eq(publicationInstalls.userId, userId)),
				db
					.select({ name: apiTokens.name, scopes: apiTokens.scopes, createdAt: apiTokens.createdAt })
					.from(apiTokens)
					.where(eq(apiTokens.userId, userId)),
			])
			return {
				exportedAt: new Date().toISOString(),
				account: { id: me.id, email: me.email, username: me.username, createdAt: me.createdAt.toISOString() },
				devices: myDevices.map((d) => ({
					slug: d.slug,
					name: d.name,
					description: d.description,
					type: d.type,
					state: d.state,
					data: d.data,
					visibility: d.visibility,
					status: d.status,
					createdAt: d.createdAt,
				})),
				displays: myDisplays,
				library,
				publications: pubs,
				comments,
				likes: likes.map((l) => l.publicationId),
				installs,
				tokens,
			}
		},

		/**
		 * Borra la cuenta y todo lo suyo. Pide la contraseña: una sesión olvidada abierta no basta.
		 * Las copias que otros instalaron de sus publicaciones siguen en sus bibliotecas.
		 */
		async delete(userId: string, password: string) {
			const me = await user(userId)
			if (!(await verifyPassword(me.passwordHash, password)))
				throw Unprocessable('wrong_password', 'La contraseña no es correcta')
			const actor = { kind: 'user' as const, userId }

			// Pantallas y dispositivos por sus casos de uso: cierran los sockets de la placa y limpian Redis
			const [myDisplays, myDevices, tokens] = await Promise.all([
				db.select({ id: displays.id, hw: displays.hardwareId }).from(displays).where(eq(displays.ownerId, userId)),
				db.select({ id: devices.id }).from(devices).where(eq(devices.ownerId, userId)),
				db.select({ hash: apiTokens.tokenHash }).from(apiTokens).where(eq(apiTokens.userId, userId)),
			])
			for (const d of myDisplays) await deleteDisplay.execute(actor, d.hw)
			for (const d of myDevices) await deleteDevice.execute(actor, d.id)

			// Lo demás cae en cascada desde users; los tokens seguirían valiendo 60 s desde su caché
			await db.delete(users).where(eq(users.id, userId))
			if (tokens.length) await redis.del(tokens.map((t) => `tok:${t.hash}`))

			// Historial en Mongo de lo que era suyo (si no, caducaría solo en 90 a 365 días)
			const deviceIds = myDevices.map((d) => d.id)
			const displayIds = myDisplays.map((d) => d.id)
			await Promise.all([
				deviceIds.length && mongo.collection('device_events').deleteMany({ deviceId: { $in: deviceIds } }),
				deviceIds.length && mongo.collection('telemetry').deleteMany({ deviceId: { $in: deviceIds } }),
				displayIds.length && mongo.collection('display_events').deleteMany({ displayId: { $in: displayIds } }),
			])

			// Todas sus sesiones, también las de otros navegadores. Solo pasa al borrar una cuenta: recorrerlas vale.
			for await (const keys of redis.scanIterator({ MATCH: 'sess:*', COUNT: 500 })) {
				const batch = Array.isArray(keys) ? keys : [keys]
				if (!batch.length) continue
				const owners = await redis.mGet(batch)
				const mine = batch.filter((_k, i) => owners[i] === userId)
				if (mine.length) await redis.del(mine)
			}
		},
	}
}
