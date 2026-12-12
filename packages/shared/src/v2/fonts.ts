// Texto de MDP2 exactamente como MetaDisplay-C6/protocol-v2/fonts/FORMAT.md (normativo).
import { decodeBase64 } from '../image'
import { BLOB_B64, MANIFEST_JSON } from './fontdata'

export type FontName = 'mono' | 'sans' | 'pixel'
type Glyph = [advance: number, bearingX: number, bearingY: number, w: number, h: number, offset: number]
interface FontSize {
	size: number
	bpp: 1 | 4
	ascent: number
	descent: number
	lineHeight: number
	blobBase: number
	blobLen: number
	glyphs: Record<string, Glyph>
}
export interface Font {
	data: FontSize
	k: number // escala entera (solo pixel usa >1)
}

let loaded: { families: Record<FontName, { sizes: FontSize[] }>; blob: Uint8Array } | undefined
function fonts() {
	loaded ??= {
		families: (JSON.parse(MANIFEST_JSON) as { families: Record<FontName, { sizes: FontSize[] }> }).families,
		blob: decodeBase64(BLOB_B64)!,
	}
	return loaded
}

export function selectFont(name: FontName, size: number): Font {
	const { sizes } = fonts().families[name]
	if (name === 'pixel') return { data: sizes[0]!, k: Math.min(Math.max(Math.floor(size / 11), 1), 6) }
	let data = sizes[0]!
	for (const s of sizes) if (s.size <= size) data = s
	return { data, k: 1 }
}

const glyphOf = (font: Font, ch: string): Glyph => font.data.glyphs[ch.codePointAt(0)!] ?? font.data.glyphs['63']!

export function textWidth(font: Font, s: string): number {
	let w = 0
	for (const ch of s) w += glyphOf(font, ch)[0]
	return w * font.k
}

// wrap voraz por U+0020 (FORMAT.md §10); `emit` corta en cuanto se llena `max`
export function wrapText(font: Font, text: string, width: number, max: number): string[] {
	const out: string[] = []
	const emit = (line: string) => {
		let end = line.length
		while (line[end - 1] === ' ') end--
		out.push(line.slice(0, end))
	}
	for (const paragraph of text.split('\n')) {
		let line: string | null = null
		for (let word of paragraph.split(' ')) {
			const cand: string = line === null ? word : `${line} ${word}`
			if (textWidth(font, cand) <= width) {
				line = cand
				continue
			}
			if (line !== null) {
				emit(line)
				line = null
				if (word === '') continue
			}
			let chars = [...word]
			while (textWidth(font, word) > width && chars.length > 1) {
				let n = 1
				while (n < chars.length && textWidth(font, chars.slice(0, n + 1).join('')) <= width) n++
				emit(chars.slice(0, n).join(''))
				chars = chars.slice(n)
				word = chars.join('')
			}
			line = word
		}
		if (line !== null) emit(line)
		if (out.length >= max) break
	}
	return out.slice(0, max)
}

export interface TextBox {
	text: string // ya con los huecos sustituidos
	font: FontName
	size: number // pedido
	x: number
	y: number
	align: 'left' | 'center' | 'right'
	w?: number | undefined
	wrap: boolean
	lines: number
	gap: number
	scroll: number // px/s; 0 = sin scroll
	t: number // $t en ms
}

// Llama a plot(px, py, cobertura 1..255) por cada píxel con tinta dentro del lienzo W×H
export function drawText(box: TextBox, W: number, H: number, plot: (px: number, py: number, cov: number) => void) {
	const { x, y, w, align } = box
	if (w !== undefined && w <= 0) return
	const font = selectFont(box.font, box.size)
	const { data, k } = font
	const max = Math.max(box.lines, 1)
	const wrap = box.wrap && w !== undefined
	const lines = wrap ? wrapText(font, box.text, w, max) : box.text.split('\n').slice(0, max)
	const x0 = w === undefined ? 0 : Math.max(x, 0)
	const x1 = w === undefined ? W : Math.min(x + w, W)
	const { blob } = fonts()

	const line = (s: string, left: number, top: number) => {
		let pen = left
		for (const ch of s) {
			if (pen >= W + 64 * k) return // nada más puede caer dentro
			const [advance, bx, by, gw, gh, offset] = glyphOf(font, ch)
			const stride = data.bpp === 1 ? (gw + 7) >> 3 : (gw + 1) >> 1
			for (let row = 0; row < gh; row++) {
				const py0 = top + (data.ascent - by + row) * k
				if (py0 >= H || py0 + k <= 0) continue
				const at = data.blobBase + offset + row * stride
				for (let col = 0; col < gw; col++) {
					const cov =
						data.bpp === 1
							? ((blob[at + (col >> 3)]! >> (7 - (col & 7))) & 1) * 255
							: ((blob[at + (col >> 1)]! >> (col & 1 ? 0 : 4)) & 15) * 17
					if (!cov) continue
					const px0 = pen + (bx + col) * k
					for (let py = Math.max(py0, 0); py < Math.min(py0 + k, H); py++)
						for (let px = Math.max(px0, x0); px < Math.min(px0 + k, x1); px++) plot(px, py, cov)
				}
			}
			pen += advance * k
		}
	}

	lines.forEach((s, i) => {
		const top = y + i * (data.lineHeight * k + box.gap)
		if (top >= H || top + data.lineHeight * k <= 0) return
		const width = textWidth(font, s)
		if (box.scroll > 0 && !wrap && w !== undefined && width > w) {
			const period = width + 2 * box.size
			const off = Math.floor((box.t * box.scroll) / 1000) % period
			line(s, x - off, top)
			line(s, x - off + period, top)
			return
		}
		let left = x
		if (w === undefined) left -= align === 'center' ? Math.floor(width / 2) : align === 'right' ? width : 0
		else if (width <= w) left += align === 'center' ? Math.floor((w - width) / 2) : align === 'right' ? w - width : 0
		line(s, left, top)
	})
}
