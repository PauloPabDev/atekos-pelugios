import { randomBytes } from 'node:crypto'
import type { OAuthDecision, OAuthRequestInfo, Scope } from '@atekos/shared'
import type { TokenHasher } from '../../../shared/crypto'
import { NotFound, Unprocessable } from '../../../shared/errors'
import type { OAuthRepository, OAuthStore } from '../domain/ports'

const CODE_TTL = 5 * 60

// Lo que se concede: nunca más de lo pedido; crear tokens solo si se marca; y escribir dispositivos incluye leerlos
// (sin devices:read las escrituras sobre un dispositivo privado responden 404).
export function grantedScopes(asked: Scope[], chosen?: Scope[]): Scope[] {
	const got = new Set(asked.filter((s) => (chosen ? chosen.includes(s) : s !== 'displays:tokens')))
	if (got.has('devices:write')) got.add('devices:read')
	if (!got.has('displays:write')) got.delete('displays:tokens')
	return [...got]
}

// Lo que hace la web con sesión: enseñar y decidir una petición de /authorize, y ver o revocar apps conectadas.
export class OAuthConsent {
	constructor(private readonly deps: { repo: OAuthRepository; store: OAuthStore; hasher: TokenHasher }) {}

	async getRequest(id: string): Promise<OAuthRequestInfo> {
		const r = await this.deps.store.getRequest(id)
		if (!r) throw NotFound('Solicitud de autorización')
		const u = new URL(r.redirectUri)
		return { clientName: r.clientName, redirectHost: u.host || u.protocol, scopes: r.scopes }
	}

	// La decisión consume la petición. El código queda a nombre de quien aprueba.
	async decide(userId: string, id: string, approve: boolean, chosen?: Scope[]): Promise<OAuthDecision> {
		// Se valida antes de consumir la petición: un error no obliga a volver a empezar.
		const pending = await this.deps.store.getRequest(id)
		if (!pending) throw NotFound('Solicitud de autorización')
		const scopes = grantedScopes(pending.scopes, chosen)
		if (approve && !scopes.length) throw Unprocessable('no_scopes', 'Marca al menos un permiso')
		const r = await this.deps.store.takeRequest(id)
		if (!r) throw NotFound('Solicitud de autorización')
		const to = new URL(r.redirectUri)
		if (approve) {
			const code = randomBytes(32).toString('base64url')
			await this.deps.store.putCode(this.deps.hasher.hash(code), { ...r, scopes, userId }, CODE_TTL)
			to.searchParams.set('code', code)
		} else {
			to.searchParams.set('error', 'access_denied')
			to.searchParams.set('error_description', 'El usuario denegó el acceso')
		}
		if (r.state !== undefined) to.searchParams.set('state', r.state)
		return { redirectTo: to.href }
	}

	listGrants(userId: string) {
		return this.deps.repo.listGrants(userId)
	}

	async revokeGrant(userId: string, id: string) {
		if (!(await this.deps.repo.revokeGrant(id, userId))) throw NotFound('App conectada')
	}
}
