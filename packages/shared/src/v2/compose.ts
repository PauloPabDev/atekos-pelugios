// Capas, color y mezcla (CONTRATO §4–§7 y A.3): lienzo RGB565, todo entero. Cada capa se pinta aparte
// (RGB565 + alfa) y se mezcla entera con lo de debajo según su opacidad.
import { rgb565 } from '../image'
import type { DecodedAsset } from './assets'
import { type Value, parseColor, toInt, toNumber, toText, truthy } from './expr'
import { type FontName, drawText } from './fonts'
import { type Point, parsePath } from './path'
import * as R from './raster'
import { type Element, type Layer, LIMITS } from './schemas'

export interface Frame {
	w: number
	h: number
	pixels: Uint16Array // RGB565 por filas, tal como se ve (ya girado)
	blended: boolean // hubo algún alfa parcial: la conformidad tolera ±3 por canal
}

// Lo que el motor aporta a cada fotograma
export interface Scene {
	w: number
	h: number
	bg: string
	layers: readonly Layer[] // en orden de arreglo
	zOverride(id: string): number | undefined
	value(v: unknown): Value // literal, «=expr» o «==literal»
	text(src: string, maxBytes: number): string // huecos sustituidos
	setI(i: number): void
	t: number // $t
	asset(id: string): DecodedAsset | undefined
}

export const div255 = (t: number) => ((t + 128) * 257) >> 16
export const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

// Mezcla dos RGB565: src con alfa `sa` sobre dst con alfa `da`; devuelve el color (el alfa es sa + da·(1−sa)).
// Sin tuplas intermedias: es el bucle caliente.
function over(src: number, sa: number, dst: number, da: number): number {
	const k = div255(da * (255 - sa))
	const oa = sa + k
	const half = oa >> 1
	// canales expandidos a 8 bits por replicación; con da=255 la división es exactamente div255
	const r = src >> 11
	const g = (src >> 5) & 63
	const b = src & 31
	const dr = dst >> 11
	const dg = (dst >> 5) & 63
	const db = dst & 31
	const red = Math.floor((((r << 3) | (r >> 2)) * sa + ((dr << 3) | (dr >> 2)) * k + half) / oa)
	const green = Math.floor((((g << 2) | (g >> 4)) * sa + ((dg << 2) | (dg >> 4)) * k + half) / oa)
	const blue = Math.floor((((b << 3) | (b >> 2)) * sa + ((db << 3) | (db >> 2)) * k + half) / oa)
	return rgb565(red, green, blue)
}

class LayerBuffer {
	readonly c: Uint16Array
	readonly a: Uint8Array
	clip: Uint8Array | undefined
	blended = false
	constructor(
		readonly w: number,
		size: number,
	) {
		this.c = new Uint16Array(size)
		this.a = new Uint8Array(size)
	}
	paint(px: number, py: number, c: number, sa: number) {
		const i = py * this.w + px
		if (sa === 0 || (this.clip && !this.clip[i])) return
		const da = this.a[i]!
		if (sa === 255) {
			this.c[i] = c
			this.a[i] = 255
			return
		}
		this.blended = true
		this.c[i] = da === 0 ? c : over(c, sa, this.c[i]!, da)
		this.a[i] = sa + div255(da * (255 - sa))
	}
	// «erase»: quita alfa de lo ya pintado en esta capa (destination-out)
	erase(px: number, py: number, sa: number) {
		const i = py * this.w + px
		if (sa === 0 || (this.clip && !this.clip[i])) return
		if (sa < 255 && this.a[i]) this.blended = true
		this.a[i] = div255(this.a[i]! * (255 - sa))
	}
}

type Ink = { c: number; a: number }
const WHITE: Ink = { c: 0xffff, a: 255 }

// null = «none»; un color inválido es negro (§5)
function ink(v: Value): Ink | null {
	const s = toText(v)
	if (s === 'none') return null
	const rgba = parseColor(s)
	return rgba ? { c: rgb565(rgba[0], rgba[1], rgba[2]), a: rgba[3] } : { c: 0, a: 255 }
}

const unit = (v: Value) => Math.floor(clamp(toNumber(v), 0, 1) * 255 + 0.5)

export function compose(scene: Scene): Frame {
	const { w: W, h: H } = scene
	const int = (v: unknown, or = 0) => (v === undefined ? or : toInt(toNumber(scene.value(v))))
	const flag = (v: unknown, or: boolean) => (v === undefined ? or : truthy(scene.value(v)))

	const bg = ink(scene.bg)?.c ?? 0
	const pixels = new Uint16Array(W * H).fill(bg)
	const buffer = new LayerBuffer(W, W * H)
	const seen = new Uint8Array(W * H)
	let blended = false

	scene.setI(0)
	const ordered = scene.layers
		.map((layer, i) => ({ layer, z: scene.zOverride(layer.id) ?? int(layer.z, i) }))
		.sort((a, b) => a.z - b.z) // estable: empate → gana la posterior en el arreglo

	for (const { layer } of ordered) {
		scene.setI(0)
		if (!flag(layer.show, true)) continue
		const opacity = layer.opacity === undefined ? 255 : unit(scene.value(layer.opacity))
		if (opacity === 0) continue
		const ox = int(layer.x)
		const oy = int(layer.y)
		buffer.a.fill(0)
		buffer.clip = layer.clip && clipMask(layer.clip, ox, oy, W, H)
		for (const e of layer.items) {
			for (let i = 0; i < (e.repeat ?? 1); i++) {
				scene.setI(i)
				element(scene, e, ox, oy, buffer, seen)
			}
		}
		for (let i = 0; i < pixels.length; i++) {
			const a = buffer.a[i]!
			if (!a) continue
			const ea = opacity === 255 ? a : div255(a * opacity)
			if (ea === 255) pixels[i] = buffer.c[i]!
			else if (ea > 0) {
				pixels[i] = over(buffer.c[i]!, ea, pixels[i]!, 255)
				blended = true
			}
		}
	}
	scene.setI(0)
	return { w: W, h: H, pixels, blended: blended || buffer.blended }
}

function clipMask(clip: NonNullable<Layer['clip']>, ox: number, oy: number, W: number, H: number): Uint8Array {
	const mask = new Uint8Array(W * H)
	const set: R.Plot = (px, py) => (mask[py * W + px] = 1)
	const n = (v: number) => toInt(v)
	const size = (v: number) => clamp(toInt(v), 0, 4096)
	if (clip.type === 'poly') {
		R.fillPolygon([clip.pts.map(([x, y]): Point => [n(x) + ox, n(y) + oy])], W, H, set)
		return mask
	}
	const x = n(clip.x) + ox
	const y = n(clip.y) + oy
	const shape =
		clip.type === 'rect'
			? R.rect(x, y, size(clip.w), size(clip.h), size(clip.r ?? 0))
			: clip.type === 'circle'
				? R.ellipse(x, y, size(clip.r), size(clip.r))
				: R.ellipse(x, y, size(clip.rx), size(clip.ry))
	R.fill(shape, W, H, set)
	return mask
}

function element(scene: Scene, e: Element, ox: number, oy: number, buffer: LayerBuffer, seen: Uint8Array) {
	const { w: W, h: H } = scene
	const int = (v: unknown, or = 0) => (v === undefined ? or : toInt(toNumber(scene.value(v))))
	const size = (v: unknown, or = 0) => clamp(int(v, or), 0, 4096)
	const flag = (v: unknown, or: boolean) => (v === undefined ? or : truthy(scene.value(v)))
	const color = (v: unknown, or: Ink | null) => (v === undefined ? or : ink(scene.value(v)))

	if (!flag(e.show, true)) return
	const alpha = e.alpha === undefined ? 255 : unit(scene.value(e.alpha))
	const erase = flag(e.erase, false)
	const dot = (px: number, py: number, c: number, a: number) =>
		erase ? buffer.erase(px, py, a) : buffer.paint(px, py, c, a)
	const pen = (k: Ink): R.Plot => {
		const a = div255(k.a * alpha)
		return (px, py) => dot(px, py, k.c, a)
	}
	// relleno y contorno de las formas cerradas (§5): sin color ni fill, contorno blanco
	const paints = (p: { fill?: unknown; color?: unknown; lw?: unknown }, max: number) => {
		const inner = color(p.fill, null)
		return { inner, outline: color(p.color, inner ? null : WHITE), lw: clamp(int(p.lw, 1), 0, max) }
	}

	switch (e.type) {
		case 'pixels': {
			const k = color(e.color, WHITE)
			if (!k) return
			const plot = pen(k)
			for (const [x, y] of e.pts) {
				const px = toInt(x) + ox
				const py = toInt(y) + oy
				if (px >= 0 && px < W && py >= 0 && py < H) plot(px, py)
			}
			return
		}
		case 'sprite': {
			const s = clamp(int(e.scale, 1), 1, 8)
			const x = int(e.x) + ox
			const y = int(e.y) + oy
			const pal = new Map<string, R.Plot>()
			for (const [ch, v] of Object.entries(e.pal)) {
				const k = color(v, null)
				if (k) pal.set(ch, pen(k))
			}
			e.rows.forEach((row, r) => {
				let col = 0
				for (const ch of row) {
					const plot = ch === '.' || ch === ' ' ? undefined : pal.get(ch)
					if (plot) R.fill(R.rect(x + col * s, y + r * s, s, s, 0), W, H, plot)
					col++
				}
			})
			return
		}
		case 'line': {
			const k = color(e.color, WHITE)
			if (!k) return
			const shape = R.line(
				int(e.x1) + ox,
				int(e.y1) + oy,
				int(e.x2) + ox,
				int(e.y2) + oy,
				clamp(int(e.lw, 1), 0, 32),
				e.cap === 'round',
				e.dash,
			)
			R.fill(shape, W, H, pen(k))
			return
		}
		case 'rect': {
			const { inner, outline, lw } = paints(e, 32)
			const [x, y, w, h, r] = [int(e.x) + ox, int(e.y) + oy, size(e.w), size(e.h), size(e.r)]
			if (inner) R.fill(R.rect(x, y, w, h, r), W, H, pen(inner))
			if (outline && lw) R.fill(R.rectRing(x, y, w, h, r, lw), W, H, pen(outline))
			return
		}
		case 'circle':
		case 'ellipse': {
			const { inner, outline, lw } = paints(e, 32)
			const cx = int(e.x) + ox
			const cy = int(e.y) + oy
			const rx = size(e.type === 'circle' ? e.r : e.rx)
			const ry = e.type === 'circle' ? rx : size(e.ry)
			if (inner) R.fill(R.ellipse(cx, cy, rx, ry), W, H, pen(inner))
			if (outline && lw) R.fill(R.ellipseRing(cx, cy, rx, ry, lw), W, H, pen(outline))
			return
		}
		case 'arc': {
			const { inner, outline, lw } = paints(e, 32)
			const r = e.r === undefined ? undefined : size(e.r)
			const shapes = R.arc(
				{
					cx: int(e.x) + ox,
					cy: int(e.y) + oy,
					rx: r ?? size(e.rx),
					ry: r ?? size(e.ry),
					start: int(e.start),
					end: int(e.end),
					ccw: flag(e.ccw, false),
				},
				lw,
				flag(e.chord, false),
				e.cap === 'round',
			)
			if (!shapes) return
			if (inner) R.fill(shapes.fill, W, H, pen(inner))
			if (outline && lw) R.fill(shapes.stroke, W, H, pen(outline))
			return
		}
		case 'poly': {
			const { inner, outline, lw } = paints(e, 8)
			const pts = e.pts.map(([x, y]): Point => [toInt(x) + ox, toInt(y) + oy])
			if (inner) R.fillPolygon([pts], W, H, pen(inner))
			if (outline) R.stroke(R.segmentsOf(pts, flag(e.closed, true)), lw, W, H, seen, pen(outline))
			return
		}
		case 'path': {
			const { inner, outline, lw } = paints(e, 8)
			const { commands } = parsePath(scene.text(e.d, LIMITS.pathBytes))
			const subpaths = R.flatten(commands.slice(0, LIMITS.pathCommands)).map((s) =>
				s.map(([x, y]): Point => [x + ox, y + oy]),
			)
			if (inner) R.fillPolygon(subpaths, W, H, pen(inner))
			if (outline)
				R.stroke(
					subpaths.flatMap((s) => R.segmentsOf(s, false)),
					lw,
					W,
					H,
					seen,
					pen(outline),
				)
			return
		}
		case 'text': {
			const k = color(e.color, WHITE)
			if (!k) return
			const a = div255(k.a * alpha)
			drawText(
				{
					text: e.text === undefined ? '' : scene.text(e.text, LIMITS.varTextBytes),
					font: (e.font ?? 'sans') as FontName,
					size: clamp(int(e.size, 14), 1, 320),
					x: int(e.x) + ox,
					y: int(e.y) + oy,
					align: e.align ?? 'left',
					w: e.w === undefined ? undefined : size(e.w),
					wrap: flag(e.wrap, false),
					lines: clamp(int(e.lines, 1), 1, 64),
					gap: size(e.gap),
					scroll: size(e.scroll),
					t: scene.t,
				},
				W,
				H,
				(px, py, cov) => dot(px, py, k.c, div255(cov * a)),
			)
			return
		}
		case 'image': {
			const img = scene.asset(e.asset)
			if (!img) return
			const s = clamp(int(e.scale, 1), 1, 8)
			const x = int(e.x) + ox
			const y = int(e.y) + oy
			const frame = ((int(e.frame) % img.n) + img.n) % img.n
			const flipX = e.flip === 'x' || e.flip === 'xy'
			const flipY = e.flip === 'y' || e.flip === 'xy'
			const x1 = Math.min(x + img.w * s, W)
			const y1 = Math.min(y + img.h * s, H)
			for (let py = Math.max(y, 0); py < y1; py++) {
				const row = Math.floor((py - y) / s)
				const line = (frame * img.h + (flipY ? img.h - 1 - row : row)) * img.w
				for (let px = Math.max(x, 0); px < x1; px++) {
					const col = Math.floor((px - x) / s)
					const i = line + (flipX ? img.w - 1 - col : col)
					dot(px, py, img.rgb565[i]!, div255(img.alpha[i]! * alpha))
				}
			}
		}
	}
}
