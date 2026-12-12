import type { RedisClientType as Redis } from 'redis'
import { NotFound } from '../../../shared/errors'
import type { DisplayOutbox } from '../../displays/domain/ports'
import type { TokenRepository } from '../domain/ports'

export class RevokeToken {
	constructor(private readonly deps: { repo: TokenRepository; redis: Redis; outbox: DisplayOutbox }) {}

	async execute(userId: string, id: string) {
		const token = await this.deps.repo.revoke(id, userId)
		if (!token) throw NotFound('Token')
		await this.deps.redis.del(`tok:${token.hash}`) // sin esto seguiría valiendo hasta 60 s desde la caché
		// El token solo se mira en el handshake: hay que cerrar los sockets ya abiertos de su pantalla. Si la placa
		// usa otro token válido, reconecta sola.
		if (token.displayId && token.scopes.includes('display:connect'))
			await this.deps.outbox.publish(token.displayId, { type: 'close', reason: 'token revocado' })
	}
}
