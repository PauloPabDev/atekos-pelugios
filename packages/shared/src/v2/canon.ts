// JSON canónico, SHA-256 (JS puro: también corre en el navegador sin contexto seguro) y hashes de MDP2 (§3, A.7).
import { decodeBase64 } from '../image'
import { compareCodePoints } from './expr'

// Claves ordenadas por punto de código (= bytes UTF-8), sin espacios; números y textos como JSON.stringify
export function canonicalJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v ?? null)).join(',')}]`
	if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
	const o = value as Record<string, unknown>
	const members = Object.keys(o)
		.filter((k) => o[k] !== undefined)
		.sort(compareCodePoints)
		.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
	return `{${members.join(',')}}`
}

// Constantes de SHA-256: partes fraccionarias de las raíces cúbicas de los 64 primeros primos
const K = new Uint32Array([
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
	0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
	0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
	0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
	0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
	0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
	0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
	0xc67178f2,
])

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n))

export function sha256(data: Uint8Array): Uint8Array {
	const buf = new Uint8Array((((data.length + 8) >> 6) + 1) << 6)
	buf.set(data)
	buf[data.length] = 0x80
	const view = new DataView(buf.buffer)
	view.setUint32(buf.length - 8, Math.floor(data.length / 0x20000000))
	view.setUint32(buf.length - 4, (data.length << 3) >>> 0)
	const h = new Uint32Array([
		0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
	])
	const w = new Uint32Array(64)
	for (let off = 0; off < buf.length; off += 64) {
		for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4)
		for (let i = 16; i < 64; i++) {
			const x = w[i - 15]!
			const y = w[i - 2]!
			w[i] = w[i - 16]! + (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) + w[i - 7]! + (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10))
		}
		let [a, b, c, d, e, f, g, hh] = h as unknown as [number, number, number, number, number, number, number, number]
		for (let i = 0; i < 64; i++) {
			const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) | 0
			const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
			hh = g
			g = f
			f = e
			e = (d + t1) | 0
			d = c
			c = b
			b = a
			a = (t1 + t2) | 0
		}
		for (const [i, v] of [a, b, c, d, e, f, g, hh].entries()) h[i] = h[i]! + v
	}
	const out = new Uint8Array(32)
	const o = new DataView(out.buffer)
	h.forEach((v, i) => o.setUint32(i * 4, v))
	return out
}

// Sin TextEncoder: shared se compila sin tipos DOM ni de Node. Un sustituto suelto pasa a U+FFFD.
export function utf8Encode(s: string): Uint8Array {
	const out: number[] = []
	for (const ch of s) {
		let c = ch.codePointAt(0)!
		if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd
		if (c < 0x80) out.push(c)
		else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63))
		else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
		else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
	}
	return new Uint8Array(out)
}

export const sha256Hex = (data: Uint8Array | string): string =>
	Array.from(sha256(typeof data === 'string' ? utf8Encode(data) : data), (b) => b.toString(16).padStart(2, '0')).join(
		'',
	)

export const templateRev = (template: unknown): string => sha256Hex(canonicalJson(template)).slice(0, 16)

export interface AssetHashInput {
	fmt: 'idx' | 'rgb'
	z: 'rle' | 'none'
	w: number
	h: number
	n: number
	key?: string | undefined
	// bytes ya decodificados o el base64 del mensaje
	data: Uint8Array | string
}

export function assetHash({ fmt, z, w, h, n, key, data }: AssetHashInput): string {
	const bytes = typeof data === 'string' ? decodeBase64(data) : data
	if (!bytes) throw new Error('data no es base64 válido')
	const header = utf8Encode(`${fmt}|${z}|${w}|${h}|${n}|${key ?? ''}|`)
	const all = new Uint8Array(header.length + bytes.length)
	all.set(header)
	all.set(bytes, header.length)
	return sha256Hex(all).slice(0, 16)
}
