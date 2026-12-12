import { lookup } from 'node:dns'
import { BlockList, isIP, type LookupFunction } from 'node:net'

// Guardia SSRF común (imágenes del MCP y webhooks de MDP2): una URL elegida desde fuera nunca puede llevar a la red
// interna (Redis, PG, la API misma) ni a los metadatos de la nube.

type Subnet = readonly [net: string, prefix: number]

const PRIVATE: Subnet[] = [
	['0.0.0.0', 8], // «esta red»
	['10.0.0.0', 8],
	['100.64.0.0', 10], // CGNAT (y metadatos de algunas nubes)
	['127.0.0.0', 8],
	['169.254.0.0', 16], // link-local: 169.254.169.254 = metadatos
	['172.16.0.0', 12],
	['192.0.0.0', 24],
	['192.168.0.0', 16],
	['198.18.0.0', 15],
	['224.0.0.0', 3], // multicast (224/4) y reservado (240/4)
	['::', 128],
	['::1', 128],
	['64:ff9b::', 96], // NAT64: llevaría a cualquier IPv4
	['fc00::', 7], // ULA
	['fe80::', 10], // link-local
	['fec0::', 10],
	['ff00::', 8], // multicast
]

// Las IPv4 mapeadas (::ffff:10.0.0.1) las comprueba BlockList con las reglas IPv4.
export function makeIpGuard(extra: Subnet[] = []) {
	const blocked = new BlockList()
	for (const [net, prefix] of [...PRIVATE, ...extra]) blocked.addSubnet(net, prefix, isIP(net) === 6 ? 'ipv6' : 'ipv4')
	return (ip: string) => {
		const v = isIP(ip)
		return v === 0 || blocked.check(ip, v === 6 ? 'ipv6' : 'ipv4')
	}
}

// La comprobación va en el lookup de la propia conexión: así un DNS que cambia entre la comprobación y la
// conexión (rebinding) no la esquiva. Una IP literal no pasa por aquí: hay que comprobarla aparte.
export const guardedLookup =
	(isForbidden: (ip: string) => boolean, error: (host: string, ip: string) => Error): LookupFunction =>
	(host, opts, cb) =>
		lookup(host, { ...opts, all: true }, (err, addrs) => {
			if (err) return cb(err, '', 0)
			const bad = addrs.find((a) => isForbidden(a.address))
			if (bad) return cb(error(host, bad.address), '', 0)
			if (opts.all) return cb(null, addrs)
			cb(null, addrs[0]!.address, addrs[0]!.family)
		})
