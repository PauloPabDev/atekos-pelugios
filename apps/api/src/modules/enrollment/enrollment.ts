// Vinculación sin tokens (SPEC 2.4 §3): la placa se registra con `(deviceId, secret)` y el usuario la vincula con un
// código de un solo uso. El código y el pollToken se guardan hasheados; el token, cifrado y solo hasta que el poll lo entrega.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { and, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { RedisClientType as Redis } from 'redis'
import { DisplayHardwareId } from '@atekos/shared'
import { EnrollInput, type ClaimInfo, type EnrollResponse, type PollResponse } from '@atekos/shared/v2'
import { deviceEnrollments as e } from '../../db/schema'
import type { makeCipher } from '../../shared/crypto'
import { AppError, Conflict, NotFound, TooManyRequests, Unauthorized, Unprocessable } from '../../shared/errors'
import { hit } from '../../shared/rate-limit'
import { MAX_DISPLAYS_PER_USER, initialTemplateV2 } from '../displays/application/create-display'
import { toDisplay } from '../displays/application/access'
import type { DeleteDisplay } from '../displays/application/delete-display'
import type { DisplayOutbox, DisplayPresence, DisplayRepository, UiPublisher } from '../displays/domain/ports'
import type { CreateToken } from '../tokens/application/create-token'
import type { TokenRepository } from '../tokens/domain/ports'
import type { VerifyToken } from '../tokens/application/verify-token'

const CODE_TTL_S = 1800
const POLL_EVERY_MS = 3000
const TOKEN_TTL_MS = 10 * 60_000

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const shortId = (hardwareId: string) => hardwareId.slice(-4).toUpperCase()

type Deps = {
	db: NodePgDatabase
	redis: Redis
	repo: DisplayRepository
	presence: DisplayPresence
	outbox: DisplayOutbox
	ui: UiPublisher
	tokens: { create: CreateToken; verify: VerifyToken; repo: TokenRepository }
	cipher: ReturnType<typeof makeCipher>
	unlink: DeleteDisplay
}

export const expired = () => new AppError(410, 'expired', 'El código caducó')

export function makeEnrollment({ db, redis, repo, presence, outbox, ui, tokens, cipher, unlink }: Deps) {
	// Revoca los tokens vivos de la pantalla (y cierra sus sockets): el secreto nuevo es la identidad vigente.
	async function revokeTokens(displayId: string) {
		const hashes = await tokens.repo.revokeByDisplay(displayId)
		if (!hashes.length) return
		await redis.del(hashes.map((h) => `tok:${h}`))
		await outbox.publish(displayId, { type: 'close', reason: 'token revocado' })
	}

	async function issueToken(userId: string, displayId: string, name: string) {
		return (await tokens.create.execute(userId, { name: `Vinculada · ${name}`.slice(0, 80), scopes: ['display:connect'], displayId }))
			.token
	}

	const find = async (code: string) => (await db.select().from(e).where(eq(e.codeHash, sha(code))))[0]

	return {
		/** POST /enroll (la placa). `base` = https://HOST. */
		async enroll(body: unknown, ip: string, base: string): Promise<EnrollResponse> {
			const r = EnrollInput.safeParse(body)
			if (!r.success) throw Unprocessable('invalid_enroll', 'Datos de registro inválidos', r.error.issues)
			const hardwareId = DisplayHardwareId.parse(r.data.deviceId)
			if (!(await hit(redis, 'enroll-ip', ip, 60, 10)) || !(await hit(redis, 'enroll-dev', hardwareId, 60, 6)))
				throw TooManyRequests()
			const secretHash = sha(r.data.secret.toLowerCase())
			const server = `${base.replace(/^http/, 'ws')}/ws/device`

			const d = await repo.findByHardwareId(hardwareId)
			const stored = d && (await repo.secretHash(d.id))
			if (d && stored && same(stored, secretHash)) {
				// ya vinculada con ese secreto: token nuevo y el anterior se revoca
				await revokeTokens(d.id)
				return { state: 'claimed', token: await issueToken(d.ownerId, d.id, d.name), server, name: d.name }
			}
			const takeover = !!stored // otro secreto (formateo duro sin red): solo el dueño puede confirmar

			const code = randomBytes(16).toString('base64url')
			const pollToken = randomBytes(32).toString('base64url')
			// el pendiente anterior de esta placa deja de valer; de paso se limpian los muy viejos
			await db.delete(e).where(and(eq(e.deviceId, hardwareId), isNull(e.claimedAt)))
			await db.delete(e).where(lt(e.expiresAt, sql`now() - interval '1 hour'`))
			await db.insert(e).values({
				deviceId: hardwareId,
				secretHash,
				codeHash: sha(code),
				pollHash: sha(pollToken),
				fw: r.data.fw,
				takeover,
				expiresAt: new Date(Date.now() + CODE_TTL_S * 1000),
			})
			return {
				state: 'pending',
				claimUrl: `${base}/v/${code}`,
				expiresInS: CODE_TTL_S,
				pollToken,
				pollEveryMs: POLL_EVERY_MS,
				...(takeover && { takeover }),
			}
		},

		/** GET /enroll/poll: el token sale UNA sola vez. */
		async poll(pollToken: string, base: string): Promise<PollResponse> {
			if (!(await hit(redis, 'enroll-poll', sha(pollToken), 60, 30))) throw TooManyRequests()
			const [row] = await db.select().from(e).where(eq(e.pollHash, sha(pollToken)))
			if (!row) throw expired()
			if (!row.claimedAt) {
				if (row.expiresAt.getTime() > Date.now()) return { state: 'pending' }
				await db.delete(e).where(eq(e.id, row.id))
				throw expired()
			}
			// atómico: dos polls a la vez no reciben el token los dos
			const [taken] = await db
				.update(e)
				.set({ tokenEnc: null })
				.where(and(eq(e.id, row.id), isNotNull(e.tokenEnc)))
				.returning({ id: e.id })
			await db.delete(e).where(eq(e.id, row.id))
			if (!taken || !row.tokenEnc || !row.tokenExpiresAt || row.tokenExpiresAt.getTime() < Date.now()) throw expired()
			return {
				state: 'claimed',
				token: cipher.decrypt(row.tokenEnc),
				server: `${base.replace(/^http/, 'ws')}/ws/device`,
				name: row.name ?? '',
			}
		},

		/** POST /enroll/release: la placa (formateo duro) se desvincula con su token. */
		async release(bearer: string | undefined) {
			const t = bearer?.startsWith('Bearer ') ? await tokens.verify.execute(bearer.slice(7)) : null
			const d = t?.displayId && t.scopes.includes('display:connect') ? await repo.findById(t.displayId) : null
			if (!d) throw Unauthorized()
			await unlink.unlink(d)
		},

		/** GET /claims/:code: sirve también sin sesión (la web pinta «inicia sesión»). */
		async info(code: string, viewerId?: string): Promise<ClaimInfo> {
			const row = await find(code)
			if (!row || row.claimedAt || row.expiresAt.getTime() < Date.now()) throw NotFound('Código')
			const d = await repo.findByHardwareId(row.deviceId)
			return {
				deviceId: row.deviceId,
				shortId: shortId(row.deviceId),
				fw: row.fw,
				expiresAt: row.expiresAt.toISOString(),
				takeover: row.takeover,
				...(d && d.ownerId === viewerId && { displayName: d.name }),
			}
		},

		/** POST /claims/:code (sesión): un solo uso. Crea la pantalla, adopta la creada a mano o re-vincula (takeover). */
		async claim(code: string, userId: string, name?: string) {
			const row = await find(code)
			if (!row || row.expiresAt.getTime() < Date.now()) throw NotFound('Código')
			// compare-and-set: el primero que llega se lo queda
			const [won] = await db
				.update(e)
				.set({ claimedAt: sql`now()` })
				.where(and(eq(e.id, row.id), isNull(e.claimedAt), sql`${e.expiresAt} > now()`))
				.returning({ id: e.id })
			if (!won) throw Conflict('Este código ya se usó', 'claim_used')
			try {
				let d = await repo.findByHardwareId(row.deviceId)
				const existing = !!d
				d ??= await repo.create(
					{ ownerId: userId, hardwareId: row.deviceId, name: name ?? `Pantalla ${shortId(row.deviceId)}`, protocol: 2 },
					initialTemplateV2(name ?? `Pantalla ${shortId(row.deviceId)}`),
					{ maxPerOwner: MAX_DISPLAYS_PER_USER },
				)
				d ??= await repo.findByHardwareId(row.deviceId) // otro la creó entre medias
				if (!d || d.ownerId !== userId) throw Conflict('Esta pantalla ya está vinculada a otra cuenta', 'owned_by_other')
				if (d.protocol !== 2)
					throw Conflict('Esta pantalla está creada como MetaDisplay 1: bórrala y vincúlala de nuevo', 'protocol_mismatch')
				if (existing && name && name !== d.name) d = await repo.rename(d.id, name)
				await repo.setSecretHash(d.id, row.secretHash)
				await revokeTokens(d.id)
				const token = await issueToken(userId, d.id, d.name)
				await db
					.update(e)
					.set({
						displayId: d.id,
						name: d.name,
						tokenEnc: cipher.encrypt(token),
						tokenExpiresAt: new Date(Date.now() + TOKEN_TTL_MS),
					})
					.where(eq(e.id, row.id))
				await ui.publish(userId, { type: 'claimed', data: { displayId: d.id, deviceId: d.hardwareId } })
				return { display: toDisplay(d, await presence.isOnline(d.id)) }
			} catch (err) {
				await db.update(e).set({ claimedAt: null }).where(eq(e.id, row.id)) // no se gastó: puede reintentar
				throw err
			}
		},
	}
}
export type Enrollment = ReturnType<typeof makeEnrollment>
