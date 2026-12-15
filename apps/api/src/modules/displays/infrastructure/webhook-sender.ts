import type { IncomingMessage } from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import { guardedLookup, makeIpGuard } from '../../../shared/ssrf'
import type { WebhookSender } from '../domain/ports'

// Respondió, pero no con 2xx: el estado se ve en el registro de entregas.
export class HttpStatusError extends Error {
	constructor(readonly status: number) {
		super(`respondió ${status}`)
	}
}

// Webhooks de MDP2 (SERVIDOR.md): solo https al 443, sin credenciales, redirecciones ni conexiones reutilizadas.

const TIMEOUT_MS = 5000 // DNS + TLS + cuerpo
const MAX_RESPONSE = 4096

const reserved = makeIpGuard([
	['192.0.2.0', 24],
	['198.51.100.0', 24],
	['203.0.113.0', 24],
	['192.88.99.0', 24],
	['2001:db8::', 32],
	['2002::', 16], // 6to4: lleva dentro cualquier IPv4
	['2001::', 32], // Teredo
])
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
// En IPv6, además, solo unicast global: fuera quedan mapeadas, `::a.b.c.d`, NAT64 local y lo que se reserve.
export const isForbiddenWebhookIp = (ip: string) => reserved(ip) || (isIP(ip) === 6 && !globalV6.check(ip, 'ipv6'))

const lookup = guardedLookup(isForbiddenWebhookIp, () => new Error('destino no permitido'))
const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, '')

function parse(raw: string) {
	if (!URL.canParse(raw)) return null
	const url = new URL(raw)
	if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return null
	// una IP literal no pasa por el lookup: se comprueba aquí
	const host = hostOf(url)
	return isIP(host) && isForbiddenWebhookIp(host) ? null : url
}

export const webhookSender: WebhookSender = {
	async allows(raw) {
		const url = parse(raw)
		if (!url) return false
		if (isIP(hostOf(url))) return true
		return new Promise<boolean>((resolve) => {
			const timer = setTimeout(() => resolve(false), TIMEOUT_MS)
			lookup(hostOf(url), { all: true }, (err) => {
				clearTimeout(timer)
				resolve(!err)
			})
		})
	},
	async post(raw, headers, body) {
		return (await webhookSender.request('POST', raw, headers, body)).body
	},
	async request(method, raw, headers, body) {
		const url = parse(raw)
		if (!url) throw new Error('destino no permitido')
		const signal = AbortSignal.timeout(TIMEOUT_MS)
		const res = await new Promise<IncomingMessage>((resolve, reject) => {
			https
				.request(url, { method, agent: false, lookup, signal, headers }, resolve)
				.on('error', reject)
				// p. ej. un 101: se cierra sin respuesta ni error y la entrega quedaría colgada
				.on('close', () => reject(new Error('cerrada sin respuesta')))
				.end(body)
		})
		try {
			const status = res.statusCode ?? 0
			if (status < 200 || status >= 300) throw new HttpStatusError(status)
			const chunks: Buffer[] = []
			let size = 0
			for await (const chunk of res as AsyncIterable<Buffer>) {
				size += chunk.length
				if (size > MAX_RESPONSE) throw new Error('respuesta demasiado grande')
				chunks.push(chunk)
			}
			return { status, body: Buffer.concat(chunks) }
		} finally {
			res.destroy()
		}
	},
}
