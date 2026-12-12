import { LIMITS, encodeAsset, type EncodedAsset } from '@atekos/shared/v2'
import jpeg from 'jpeg-js'
import { PNG } from 'pngjs'
import { taps, tooLarge, type RawImage } from '../../../mcp/images'
import { Unprocessable } from '../../../shared/errors'
import type { ConvertOptions } from '../domain/ports'

// PNG/JPEG → asset MDP2 (§10.4). Síncrono y pesado: en la API solo corre dentro de asset-worker.ts.

const MAX_SIDE = 2048
const MAX_ASSET_SIDE = 320

const unsupported = (message: string) => Unprocessable('unsupported_image', message)
const checkSides = (w: number, h: number) => {
	if (w < 1 || h < 1) throw unsupported('Imagen vacía')
	if (w > MAX_SIDE || h > MAX_SIDE) throw tooLarge(`La imagen mide ${w}×${h}: como mucho ${MAX_SIDE}×${MAX_SIDE}`)
}

// La cabecera se comprueba antes de descomprimir nada. pngjs descomprime sin tope un PNG entrelazado y obedece a un
// segundo IHDR: con cualquiera de las dos cosas una imagen de pocos KB reservaría GB.
function checkPng(buf: Buffer) {
	if (buf.length < 33 || buf.readUInt32BE(8) !== 13 || buf.toString('latin1', 12, 16) !== 'IHDR')
		throw unsupported('PNG incompleto')
	checkSides(buf.readUInt32BE(16), buf.readUInt32BE(20))
	if (buf[28] !== 0) throw unsupported('PNG entrelazado: guárdalo sin entrelazado')
	for (let at = 33; at + 8 <= buf.length; at += 12 + buf.readUInt32BE(at))
		if (buf.toString('latin1', at + 4, at + 8) === 'IHDR') throw unsupported('PNG con dos cabeceras')
}

function decode(buf: Buffer): RawImage {
	if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
		checkPng(buf)
		try {
			return PNG.sync.read(buf)
		} catch (err) {
			throw unsupported(`PNG inválido: ${(err as Error).message}`)
		}
	}
	if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
		let img: RawImage
		try {
			img = jpeg.decode(buf, {
				useTArray: true,
				formatAsRGBA: true,
				maxResolutionInMP: MAX_SIDE ** 2 / 1e6,
				maxMemoryUsageInMB: 256,
			})
		} catch (err) {
			const message = (err as Error).message
			if (message.includes('maxResolutionInMP') || message.includes('maxMemoryUsageInMB'))
				throw tooLarge(`La imagen pasa de ${MAX_SIDE}×${MAX_SIDE} px`)
			throw unsupported(`JPEG inválido: ${message}`)
		}
		checkSides(img.width, img.height)
		return img
	}
	throw unsupported('Solo PNG o JPEG')
}

// Un fotograma a w×h, promediando con alfa premultiplicado (lo transparente no tiñe los bordes).
// contain deja transparente lo que sobra; cover recorta el centro; stretch deforma.
function resize(src: RawImage, w: number, h: number, fit: ConvertOptions['fit']): Uint8Array {
	const { width: sw, height: sh, data } = src
	if (sw === w && sh === h) return data.slice()
	let [dx, dy, dw, dh, sx, sy, cw, ch] = [0, 0, w, h, 0, 0, sw, sh]
	if (fit === 'contain') {
		const s = Math.min(w / sw, h / sh)
		dw = Math.max(1, Math.round(sw * s))
		dh = Math.max(1, Math.round(sh * s))
		dx = (w - dw) >> 1
		dy = (h - dh) >> 1
	} else if (fit === 'cover') {
		const s = Math.max(w / sw, h / sh)
		cw = w / s
		ch = h / s
		sx = (sw - cw) / 2
		sy = (sh - ch) / 2
	}
	const tx = taps(sx, cw, dw, sw)
	const ty = taps(sy, ch, dh, sh)
	const out = new Uint8Array(w * h * 4)
	for (let y = 0; y < dh; y++)
		for (let x = 0; x < dw; x++) {
			let [r, g, b, a] = [0, 0, 0, 0]
			for (const [j, wy] of ty[y]!)
				for (const [k, wx] of tx[x]!) {
					const i = (j * sw + k) * 4
					const wa = wy * wx * data[i + 3]!
					r += wa * data[i]!
					g += wa * data[i + 1]!
					b += wa * data[i + 2]!
					a += wa
				}
			if (a > 0) out.set([r / a, g / a, b / a, a].map(Math.round), ((dy + y) * w + dx + x) * 4)
		}
	return out
}

export function convertImage(file: Buffer, { frames, fit, w, h }: ConvertOptions): EncodedAsset {
	const src = decode(file)
	if (src.height % frames)
		throw Unprocessable('unsupported_image', `El alto (${src.height}) no se divide en ${frames} fotogramas iguales`)
	const sh = src.height / frames
	let outW = w ?? (h === undefined ? src.width : Math.max(1, Math.round((src.width * h) / sh)))
	let outH = h ?? (w === undefined ? sh : Math.max(1, Math.round((sh * w) / src.width)))
	// Sin tamaño pedido se reduce hasta que quepa; uno pedido que no cabe lo rechaza encodeAsset.
	if (w === undefined && h === undefined) {
		const s = Math.min(
			1,
			MAX_ASSET_SIDE / outW,
			MAX_ASSET_SIDE / outH,
			Math.sqrt(LIMITS.assetPixels / (outW * outH * frames)),
		)
		outW = Math.max(1, Math.floor(outW * s))
		outH = Math.max(1, Math.floor(outH * s))
	}
	// antes de reservar memoria (§10.4)
	if (outW > MAX_ASSET_SIDE || outH > MAX_ASSET_SIDE || outW * outH * frames > LIMITS.assetPixels)
		throw tooLarge(`${outW}×${outH}×${frames} supera 320 de lado o ${LIMITS.assetPixels} píxeles: pide menos w/h`)

	const rgba = new Uint8Array(outW * outH * frames * 4)
	for (let i = 0; i < frames; i++) {
		const size = src.width * sh * 4
		const frame = { width: src.width, height: sh, data: src.data.subarray(i * size, (i + 1) * size) }
		rgba.set(resize(frame, outW, outH, fit), i * outW * outH * 4)
	}
	return encodeAsset(rgba, outW, outH, frames)
}
