// Assets de MDP2 (CONTRATO §7, §10.4 y A.7): RGBA → mensaje `asset` y vuelta. TS puro (navegador y Node).
import { decodeBase64, encodeBase64, rgb565 } from '../image'
import { assetHash } from './canon'
import { LIMITS } from './schemas'

export interface EncodedAsset {
	fmt: 'idx' | 'rgb'
	z: 'none' | 'rle'
	w: number
	h: number // de un fotograma
	n: number
	key?: string // 4 hex en minúsculas
	data: string // base64
	hash: string
	bytes: number // tamaño binario de `data`, sin el base64
}

export interface AssetInput {
	fmt: 'idx' | 'rgb'
	z: 'none' | 'rle'
	w: number
	h: number
	n: number
	key?: string | undefined
	data: string
	hash?: string | undefined // si viene, se comprueba
}

export interface DecodedAsset {
	w: number
	h: number
	n: number
	rgb565: Uint16Array // w·h·n, fotograma tras fotograma
	alpha: Uint8Array // 0 = transparente
}

export class AssetError extends Error {
	constructor(
		readonly code: 'bad_value' | 'limit' | 'asset_mismatch',
		message: string,
	) {
		super(message)
		this.name = 'AssetError'
	}
}

const isInt = (v: unknown, max: number): boolean => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max

// Antes de reservar memoria (§7)
function checkSize(w: number, h: number, n: number): number {
	if (!isInt(w, 320) || !isInt(h, 320) || !isInt(n, LIMITS.repeat))
		throw new AssetError('limit', `Tamaño no admitido ${w}×${h}×${n} (w,h de 1 a 320; n de 1 a 64)`)
	const total = w * h * n
	if (total > LIMITS.assetPixels) throw new AssetError('limit', `w·h·n = ${total} supera ${LIMITS.assetPixels}`)
	return total
}

// Tiradas [n-1][píxel] con 1..256 píxeles iguales; pueden cruzar filas
function rle(px: ArrayLike<number>, size: 1 | 2): number[] {
	const out: number[] = []
	for (let i = 0; i < px.length;) {
		const v = px[i]!
		let n = 1
		while (n < 256 && px[i + n] === v) n++
		out.push(n - 1)
		if (size === 2) out.push(v >> 8)
		out.push(v & 255)
		i += n
	}
	return out
}

function raw(px: ArrayLike<number>, size: 1 | 2): Uint8Array {
	const out = new Uint8Array(px.length * size)
	for (let i = 0; i < px.length; i++) {
		if (size === 2) out[i * 2] = px[i]! >> 8
		out[i * size + size - 1] = px[i]! & 255
	}
	return out
}

export function encodeAsset(rgba: Uint8Array, w: number, h: number, n: number): EncodedAsset {
	const total = checkSize(w, h, n)
	if (rgba.length !== total * 4) throw new AssetError('bad_value', `rgba debe tener ${total * 4} bytes`)

	const color = new Uint16Array(total)
	const alpha = new Uint8Array(total)
	const palette = new Map<number, number>() // color565·256 + alfa → índice
	const index = new Uint8Array(total)
	for (let i = 0; i < total; i++) {
		const a = rgba[i * 4 + 3]!
		// todo lo invisible es el mismo color: no gasta entradas de paleta
		const c = a === 0 ? 0 : rgb565(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!)
		color[i] = c
		alpha[i] = a
		if (palette.size > 256) continue
		const entry = c * 256 + a
		let at = palette.get(entry)
		if (at === undefined) palette.set(entry, (at = palette.size))
		index[i] = at
	}

	const fmt = palette.size <= 256 ? 'idx' : 'rgb'
	const head: number[] = []
	let pixels: ArrayLike<number> = index
	let key: number | undefined
	if (fmt === 'idx') {
		head.push(palette.size - 1)
		for (const entry of palette.keys()) {
			const c = Math.floor(entry / 256)
			head.push(c >> 8, c & 255, entry % 256)
		}
	} else {
		if (alpha.some((a) => a < 128)) {
			const used = new Set<number>()
			for (let i = 0; i < total; i++) if (alpha[i]! >= 128) used.add(color[i]!)
			key = 0xf81f
			while (used.has(key)) key = (key + 1) & 0xffff
			for (let i = 0; i < total; i++) if (alpha[i]! < 128) color[i] = key
		}
		pixels = color
	}

	const size = fmt === 'idx' ? 1 : 2
	const runs = rle(pixels, size)
	const z = runs.length < total * size ? 'rle' : 'none'
	const body = z === 'rle' ? runs : raw(pixels, size)
	const bin = new Uint8Array(head.length + body.length)
	bin.set(head)
	bin.set(body, head.length)

	const hex = key?.toString(16).padStart(4, '0')
	return {
		fmt,
		z,
		w,
		h,
		n,
		...(hex !== undefined && { key: hex }),
		data: encodeBase64(bin),
		hash: assetHash({ fmt, z, w, h, n, key: hex, data: bin }),
		bytes: bin.length,
	}
}

export function decodeAsset(msg: AssetInput): DecodedAsset {
	const { fmt, z, w, h, n, key, data, hash } = msg
	const total = checkSize(w, h, n)
	if ((fmt !== 'idx' && fmt !== 'rgb') || (z !== 'none' && z !== 'rle'))
		throw new AssetError('bad_value', `fmt «${fmt}» o z «${z}» no admitidos`)
	if (key !== undefined && !/^[0-9a-f]{4}$/.test(key)) throw new AssetError('bad_value', 'key son 4 hex en minúsculas')
	// peor caso: paleta llena + tiradas de 3 bytes por píxel
	if (typeof data !== 'string' || data.length > 4 * Math.ceil((1 + 256 * 3 + total * 3) / 3))
		throw new AssetError('asset_mismatch', 'data es demasiado largo para w·h·n')
	const bin = decodeBase64(data)
	if (!bin) throw new AssetError('bad_value', 'data no es base64 válido')
	if (hash !== undefined && assetHash({ fmt, z, w, h, n, key, data: bin }) !== hash)
		throw new AssetError('asset_mismatch', 'El hash no coincide con los datos')

	const short = () => new AssetError('asset_mismatch', `data no contiene exactamente ${total} píxeles`)
	const entries = fmt === 'idx' ? (bin[0] ?? 0) + 1 : 0
	let at = fmt === 'idx' ? 1 + entries * 3 : 0
	if (bin.length < at) throw short()
	const size = fmt === 'idx' ? 1 : 2
	const read = () => (size === 1 ? bin[at++]! : (bin[at++]! << 8) | bin[at++]!)

	const pixels = new Uint16Array(total) // índices o colores
	if (z === 'none') {
		if (bin.length - at !== total * size) throw short()
		for (let i = 0; i < total; i++) pixels[i] = read()
	} else {
		let o = 0
		while (at < bin.length) {
			if (at + 1 + size > bin.length) throw short()
			const count = bin[at++]! + 1
			if (o + count > total) throw short()
			pixels.fill(read(), o, (o += count))
		}
		if (o !== total) throw short()
	}

	const alpha = new Uint8Array(total)
	if (fmt === 'idx') {
		for (let i = 0; i < total; i++) {
			const p = pixels[i]!
			if (p >= entries) {
				pixels[i] = 0 // índice fuera de la paleta = transparente
				continue
			}
			pixels[i] = (bin[1 + p * 3]! << 8) | bin[2 + p * 3]!
			alpha[i] = bin[3 + p * 3]!
		}
	} else {
		const k = key === undefined ? -1 : parseInt(key, 16)
		for (let i = 0; i < total; i++) alpha[i] = pixels[i] === k ? 0 : 255
	}
	return { w, h, n, rgb565: pixels, alpha }
}
