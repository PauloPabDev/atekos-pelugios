import type { RedisClientType as Redis } from 'redis'
import type { Actor } from '../../devices/domain/policy'
import type { DisplayRecord, UiPublisher } from '../domain/ports'
import { findAdmin, type DisplayDeps } from './access'

export class DeleteDisplay {
	constructor(private readonly deps: Pick<DisplayDeps, 'repo' | 'outbox'> & { redis: Redis; ui: UiPublisher }) {}

	// Solo sesión (DISENO §3).
	async execute(actor: Extract<Actor, { kind: 'user' }>, hardwareId: string) {
		await this.unlink(await findAdmin(this.deps.repo, actor, hardwareId))
	}

	// Desvincular (SPEC 2.4 §3.4): borra la pantalla con su secreto, revoca los tokens (caen en cascada) y cierra los
	// sockets con `close(1008, 'unlinked')`. También es lo que hace `POST /enroll/release` con el token de la placa.
	async unlink(d: DisplayRecord) {
		const { repo, redis, outbox, ui } = this.deps
		const hashes = await repo.delete(d.id)
		// Los tokens ligados cayeron en cascada, pero seguirían valiendo hasta 60 s desde `tok:{hash}`.
		if (hashes.length) await redis.del(hashes.map((h) => `tok:${h}`))
		await redis.del([`mdp2:${d.id}`, `mdp2:deliveries:${d.id}`]) // dedupe y generación de conexión, y entregas
		await outbox.publish(d.id, { type: 'close', reason: 'unlinked' }) // cada instancia cierra sus sockets de esta pantalla
		await ui.publish(d.ownerId, { type: 'deleted', data: { displayId: d.id } })
	}
}
