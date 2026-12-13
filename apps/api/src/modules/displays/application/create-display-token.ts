import type { Logger } from 'pino'
import type { RedisClientType as Redis } from 'redis'
import { AppError, Forbidden, TooManyRequests } from '../../../shared/errors'
import { hit } from '../../../shared/rate-limit'
import { canCreate, type Actor } from '../../devices/domain/policy'
import type { CreateToken } from '../../tokens/application/create-token'
import { findAdmin, type DisplayDeps } from './access'

export const DISPLAY_TOKENS_PER_HOUR = 10

type Deps = Pick<DisplayDeps, 'repo' | 'eventLog'> & { redis: Redis; logger: Logger; tokens: CreateToken }

// El token que va dentro de una pantalla, pedido por una app conectada (MCP). Es la única excepción a «un token no
// crea tokens», y por eso no admite opciones: solo display:connect y ligado a esa pantalla. Sin caducidad, como en
// la web por defecto (la placa no sabe renovarlo).
export class CreateDisplayToken {
	constructor(private readonly deps: Deps) {}

	async execute(actor: Actor, hardwareId: string) {
		const { repo, eventLog, redis, logger, tokens } = this.deps
		if (actor.kind === 'anonymous' || !canCreate(actor, 'displays:write')) throw Forbidden()
		if (actor.kind === 'token' && !actor.scopes.includes('displays:tokens'))
			throw new AppError(
				403,
				'forbidden',
				'Esta app no puede crear tokens de pantalla. El usuario puede volver a conectarla y marcar ese permiso, o crear el token en la web (Tokens).',
			)
		const d = await findAdmin(repo, actor, hardwareId)
		if (!(await hit(redis, 'display-token', actor.userId, 3600, DISPLAY_TOKENS_PER_HOUR))) throw TooManyRequests()
		const { id, name, prefix, scopes, expiresAt, token } = await tokens.execute(actor.userId, {
			name: `MCP · ${d.name}`.slice(0, 80),
			scopes: ['display:connect'],
			displayId: d.id,
		})
		const by = { kind: actor.kind, id: actor.kind === 'user' ? actor.userId : actor.tokenId }
		// auditado antes de entregarlo: si falla, el secreto no llega a salir de aquí
		await eventLog.appendCommand({
			displayId: d.id,
			ownerId: d.ownerId,
			command: { type: 'token.create', tokenId: id, prefix },
			actor: by,
		})
		logger.info({ displayId: d.id, tokenId: id, actor: by }, 'token de pantalla creado')
		return { deviceId: d.hardwareId, tokenId: id, name, scopes, expiresAt, token }
	}
}
