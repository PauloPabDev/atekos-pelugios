import { describe, expect, it } from 'vitest'
import { decodeBase64, encodeBase64, rgb565 } from '../image'
import { AssetError, decodeAsset, encodeAsset } from './assets'
import { assetHash } from './canon'
import { AssetMessage } from './schemas'
import { verifyAsset } from './validate'

// RGBA a partir de una función de píxel
function rgba(w: number, h: number, n: number, f: (i: number) => number[]) {
	const out = new Uint8Array(w * h * n * 4)
	for (let i = 0; i < w * h * n; i++) out.set(f(i), i * 4)
	return out
}

const roundTrip = (src: Uint8Array, w: number, h: number, n: number) => {
	const enc = encodeAsset(src, w, h, n)
	const msg = AssetMessage.parse({ type: 'asset', id: 'a', ...enc })
	expect(verifyAsset(msg)).toEqual([])
	expect(enc.bytes).toBe(decodeBase64(enc.data)!.length)
	return { enc, dec: decodeAsset(enc) }
}

describe('assets', () => {
	it('idx con alfa parcial; lo invisible comparte entrada', () => {
		const src = rgba(8, 4, 2, (i) => (i < 20 ? [i, 7, 9, 0] : i < 40 ? [255, 0, 0, 128] : [0, 255, 0, 255]))
		const { enc, dec } = roundTrip(src, 8, 4, 2)
		expect(enc).toMatchObject({ fmt: 'idx', z: 'rle', w: 8, h: 4, n: 2 })
		expect(enc.key).toBeUndefined()
		expect(decodeBase64(enc.data)![0]).toBe(2) // 3 entradas
		expect(dec.alpha[0]).toBe(0)
		expect([dec.rgb565[20], dec.alpha[20]]).toEqual([0xf800, 128])
		expect([dec.rgb565[63], dec.alpha[63]]).toEqual([0x07e0, 255])
	})

	it('sin RLE cuando no ahorra', () => {
		const { enc } = roundTrip(
			rgba(4, 4, 1, (i) => [i * 16, i * 16, i * 16, 255]),
			4,
			4,
			1,
		)
		expect(enc.z).toBe('none')
	})

	it('256 colores → idx; 257 → rgb con clave que no choca', () => {
		const color = (i: number) => [(i & 31) << 3, ((i >> 5) & 63) << 2, 0, 255]
		const a = roundTrip(rgba(16, 16, 1, color), 16, 16, 1)
		expect(a.enc.fmt).toBe('idx')
		expect(a.enc.bytes).toBe(1 + 256 * 3 + 256)

		// 0 es transparente y un píxel usa justo el color 0xf81f
		const src = rgba(32, 16, 1, (i) => (i === 0 ? [1, 2, 3, 100] : i === 1 ? [255, 0, 255, 255] : color(i)))
		const b = roundTrip(src, 32, 16, 1)
		expect(b.enc).toMatchObject({ fmt: 'rgb', key: 'f821' }) // f81f y f820 están usados
		expect(b.dec.alpha[0]).toBe(0)
		expect([b.dec.rgb565[1], b.dec.alpha[1]]).toEqual([0xf81f, 255])
		for (let i = 2; i < 512; i++) expect(b.dec.rgb565[i]).toBe(rgb565(color(i)[0]!, color(i)[1]!, 0))
	})

	it('rgb sin transparencia no lleva clave; RLE cruza filas', () => {
		const src = rgba(100, 8, 1, (i) => (i < 300 ? [(i & 31) << 3, ((i >> 5) & 63) << 2, 0, 255] : [0, 0, 255, 255]))
		const { enc, dec } = roundTrip(src, 100, 8, 1)
		expect(enc).toMatchObject({ fmt: 'rgb', z: 'rle' })
		expect(enc.key).toBeUndefined()
		expect(dec.rgb565[799]).toBe(0x001f)
		expect(dec.alpha.every((a) => a === 255)).toBe(true)
	})

	it('índice fuera de paleta = transparente', () => {
		const data = encodeBase64(Uint8Array.from([0, 0xff, 0xff, 255, 0, 1]))
		const dec = decodeAsset({ fmt: 'idx', z: 'none', w: 2, h: 1, n: 1, data })
		expect([...dec.alpha]).toEqual([255, 0])
		expect([...dec.rgb565]).toEqual([0xffff, 0])
	})

	it('rechaza tamaños, longitudes y hashes erróneos', () => {
		const code = (f: () => unknown) => {
			try {
				f()
			} catch (e) {
				return (e as AssetError).code
			}
		}
		const bin = (...b: number[]) => encodeBase64(Uint8Array.from(b))
		const base = { fmt: 'rgb', z: 'none', w: 2, h: 1, n: 1 } as const
		expect(code(() => decodeAsset({ ...base, w: 320, h: 320, n: 64, data: '' }))).toBe('limit')
		expect(code(() => decodeAsset({ ...base, w: 321, data: '' }))).toBe('limit')
		expect(code(() => encodeAsset(new Uint8Array(0), 320, 320, 1))).toBe('limit')
		expect(code(() => encodeAsset(new Uint8Array(4), 2, 1, 1))).toBe('bad_value')
		expect(code(() => decodeAsset({ ...base, data: bin(1, 2, 3) }))).toBe('asset_mismatch')
		expect(code(() => decodeAsset({ ...base, data: bin(1, 2, 3, 4, 5) }))).toBe('asset_mismatch')
		expect(code(() => decodeAsset({ ...base, z: 'rle', data: bin(2, 0, 0) }))).toBe('asset_mismatch') // sobran
		expect(code(() => decodeAsset({ ...base, z: 'rle', data: bin(0, 0, 0) }))).toBe('asset_mismatch') // faltan
		expect(code(() => decodeAsset({ ...base, z: 'rle', data: bin(1, 0, 0, 0) }))).toBe('asset_mismatch') // resto
		expect(code(() => decodeAsset({ ...base, data: '!!!!' }))).toBe('bad_value')
		expect(code(() => decodeAsset({ ...base, data: 'A'.repeat(4000) }))).toBe('asset_mismatch')
		const data = bin(0, 1, 0, 2)
		const hash = assetHash({ ...base, data })
		expect(decodeAsset({ ...base, data, hash }).rgb565[1]).toBe(2)
		expect(code(() => decodeAsset({ ...base, data, hash: '0'.repeat(16) }))).toBe('asset_mismatch')
	})
})
