/// <reference types="node" />
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { decodeBase64 } from '../image'
import { BLOB_B64, MANIFEST_JSON } from './fontdata'
import { drawText, selectFont, textWidth, wrapText, type TextBox } from './fonts'

const source = fileURLToPath(new URL('../../../../../MetaDisplay-C6/protocol-v2/fonts/', import.meta.url))
const data = fileURLToPath(new URL('./fontdata.ts', import.meta.url))

describe.skipIf(!existsSync(source))('fuentes vendorizadas', () => {
	it('fontdata.ts es idéntico al origen (MDP2_WRITE_FONTS=1 lo regenera)', () => {
		const manifest = readFileSync(source + 'manifest.json', 'utf8')
		const blob = readFileSync(source + 'fonts.bin.b64', 'utf8').trim()
		if (process.env.MDP2_WRITE_FONTS) {
			const head = readFileSync(data, 'utf8').split('export const')[0]!
			writeFileSync(
				data,
				`${head}export const MANIFEST_JSON: string = ${JSON.stringify(manifest)}\nexport const BLOB_B64: string = '${blob}'\n`,
			)
			return
		}
		expect(MANIFEST_JSON === manifest).toBe(true)
		expect(BLOB_B64 === blob).toBe(true)
	})
})

const box = (o: Partial<TextBox>): TextBox => ({
	text: '',
	font: 'sans',
	size: 14,
	x: 0,
	y: 0,
	align: 'left',
	wrap: false,
	lines: 1,
	gap: 0,
	scroll: 0,
	t: 0,
	...o,
})

function ink(o: Partial<TextBox>, W = 172, H = 320) {
	const out = new Map<string, number>()
	drawText(box(o), W, H, (px, py, cov) => out.set(`${px},${py}`, cov))
	return out
}
const bounds = (pixels: Map<string, number>) => {
	const xs = [...pixels.keys()].map((k) => Number(k.split(',')[0]))
	const ys = [...pixels.keys()].map((k) => Number(k.split(',')[1]))
	return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
}
const shifted = (pixels: Map<string, number>, dx: number, dy: number) =>
	new Map(
		[...pixels].map(([k, v]) => {
			const [x, y] = k.split(',').map(Number) as [number, number]
			return [`${x + dx},${y + dy}`, v]
		}),
	)

describe('texto', () => {
	it('el blob coincide con el sha256 del manifiesto', () => {
		const { blob } = JSON.parse(MANIFEST_JSON) as { blob: { sha256: string; bytes: number } }
		const bytes = decodeBase64(BLOB_B64)!
		expect(bytes.length).toBe(blob.bytes)
		expect(createHash('sha256').update(bytes).digest('hex')).toBe(blob.sha256)
	})

	it('selección de tamaño', () => {
		expect([5, 10, 15, 16, 99].map((s) => selectFont('mono', s).data.size)).toEqual([10, 10, 12, 16, 24])
		expect([1, 14, 24, 31, 32].map((s) => selectFont('sans', s).data.size)).toEqual([12, 12, 24, 24, 32])
		expect([1, 11, 21, 22, 66, 320].map((s) => selectFont('pixel', s).k)).toEqual([1, 1, 1, 2, 6, 6])
	})

	it('mono es monoespaciada; desconocido = «?»; pixel escala en bloques', () => {
		const mono = selectFont('mono', 10)
		expect(textWidth(mono, 'iW€ñ')).toBe(24)
		expect(ink({ text: '中', font: 'mono' })).toEqual(ink({ text: '?', font: 'mono' }))
		const small = ink({ text: 'A', font: 'pixel', size: 11 })
		const big = ink({ text: 'A', font: 'pixel', size: 22 })
		expect(big.size).toBe(small.size * 4)
		for (const k of big.keys()) {
			const [x, y] = k.split(',').map(Number) as [number, number]
			expect(small.has(`${x >> 1},${y >> 1}`)).toBe(true)
		}
	})

	it('alineación sin y con w; si no cabe va a la izquierda', () => {
		const text = 'Hola'
		const W = textWidth(selectFont('sans', 16), text)
		const base = ink({ text, size: 16, x: 0 }, 400)
		expect(ink({ text, size: 16, x: 100, align: 'center' }, 400)).toEqual(shifted(base, 100 - Math.floor(W / 2), 0))
		expect(ink({ text, size: 16, x: 100, align: 'right' }, 400)).toEqual(shifted(base, 100 - W, 0))
		expect(ink({ text, size: 16, x: 10, w: 101, align: 'center' }, 400)).toEqual(
			shifted(base, 10 + Math.floor((101 - W) / 2), 0),
		)
		const cut = ink({ text, size: 16, x: 10, w: 12, align: 'right' }, 400)
		expect(bounds(cut).x0).toBeGreaterThanOrEqual(10)
		expect(bounds(cut).x1).toBeLessThan(22)
		expect(ink({ text, w: 0 }).size).toBe(0)
	})

	it('wrap: parte por espacios, corta palabras largas, respeta \\n y lines', () => {
		const f = selectFont('mono', 10) // 6 px por carácter
		expect(wrapText(f, 'uno dos tres', 42, 9)).toEqual(['uno dos', 'tres'])
		expect(wrapText(f, 'abcdefghij xy', 24, 9)).toEqual(['abcd', 'efgh', 'ij', 'xy'])
		expect(wrapText(f, 'a\n\nb', 60, 9)).toEqual(['a', '', 'b'])
		expect(wrapText(f, 'uno dos tres', 18, 2)).toEqual(['uno', 'dos'])
		expect(wrapText(f, ' abcd', 18, 9)).toEqual(['', 'abc', 'd']) // las palabras vacías cuentan
		expect(wrapText(f, 'ab', 3, 9)).toEqual(['a', 'b'])
	})

	it('scroll: fase con $t, periodo W + 2·size y recorte a la caja', () => {
		const o = { text: 'desplazamiento largo', size: 12, x: 20, w: 60, scroll: 10 }
		const W = textWidth(selectFont('sans', 12), o.text)
		const at0 = ink({ ...o, t: 0 })
		expect(at0).toEqual(ink({ ...o, scroll: 0 }))
		expect(ink({ ...o, t: (W + 24) * 100 })).toEqual(at0)
		const at = ink({ ...o, t: 799 }) // floor(7,99) = 7 px
		expect([...at.keys()].every((k) => Number(k.split(',')[0]) >= 20 && Number(k.split(',')[0]) < 80)).toBe(true)
		const inner = (m: Map<string, number>, lo: number, hi: number) =>
			new Map([...m].filter(([k]) => Number(k.split(',')[0]) >= lo && Number(k.split(',')[0]) < hi))
		expect(inner(at, 20, 73)).toEqual(inner(shifted(at0, -7, 0), 20, 73))
	})

	it('líneas: alto n·lineHeight + (n−1)·gap', () => {
		const { lineHeight } = selectFont('sans', 12).data
		const one = ink({ text: 'x', size: 12 })
		const two = ink({ text: 'x\nx', size: 12, lines: 2, gap: 3 })
		expect(two).toEqual(new Map([...one, ...shifted(one, 0, lineHeight + 3)]))
		expect(ink({ text: 'x\nx', size: 12 })).toEqual(one) // lines=1
	})
})
