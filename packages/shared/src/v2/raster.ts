// Geometría de MDP2 (CONTRATO A.2). Un píxel pertenece a la forma si su CENTRO está dentro; se trabaja en
// coordenadas dobladas (centro del píxel = 2p+1). Las entradas ya son enteras (A.1).
import type { PathCommand, Point } from './path'

export type Plot = (px: number, py: number) => void

// Caja [x0,x1)×[y0,y1) y test de pertenencia
export interface Shape {
	x0: number
	y0: number
	x1: number
	y1: number
	has(px: number, py: number): boolean
}

export const EMPTY: Shape = { x0: 0, y0: 0, x1: 0, y1: 0, has: () => false }

// Recorta al lienzo antes de rasterizar
export function fill(s: Shape, W: number, H: number, plot: Plot) {
	const x1 = Math.min(s.x1, W)
	const y1 = Math.min(s.y1, H)
	for (let py = Math.max(s.y0, 0); py < y1; py++)
		for (let px = Math.max(s.x0, 0); px < x1; px++) if (s.has(px, py)) plot(px, py)
}

export function rect(x: number, y: number, w: number, h: number, r: number): Shape {
	if (w <= 0 || h <= 0) return EMPTY
	const q = Math.max(0, Math.min(r, Math.floor(w / 2), Math.floor(h / 2)))
	const x1 = x + w
	const y1 = y + h
	return {
		x0: x,
		y0: y,
		x1,
		y1,
		has(px, py) {
			if (px < x || px >= x1 || py < y || py >= y1) return false
			const cx = px < x + q ? x + q : px >= x1 - q ? x1 - q : undefined
			const cy = py < y + q ? y + q : py >= y1 - q ? y1 - q : undefined
			if (cx === undefined || cy === undefined) return true
			const dx = 2 * px + 1 - 2 * cx
			const dy = 2 * py + 1 - 2 * cy
			return dx * dx + dy * dy <= 4 * q * q
		},
	}
}

// El círculo es la elipse con rx=ry. Con radios ≤4096 y |d|≤2r ningún producto pasa de 2^53.
export function ellipse(cx: number, cy: number, rx: number, ry: number): Shape {
	if (rx <= 0 || ry <= 0) return EMPTY
	const a = rx * rx
	const b = ry * ry
	return {
		x0: cx - rx,
		y0: cy - ry,
		x1: cx + rx,
		y1: cy + ry,
		has(px, py) {
			const dx = 2 * px + 1 - 2 * cx
			const dy = 2 * py + 1 - 2 * cy
			return dx * dx * b + dy * dy * a <= 4 * a * b
		},
	}
}

const minus = (outer: Shape, inner: Shape): Shape => ({
	...outer,
	has: (px, py) => outer.has(px, py) && !inner.has(px, py),
})

// Contornos interiores: si el interior no existe, todo es contorno
export const rectRing = (x: number, y: number, w: number, h: number, r: number, lw: number) =>
	minus(rect(x, y, w, h, r), rect(x + lw, y + lw, w - 2 * lw, h - 2 * lw, Math.max(r - lw, 0)))
export const ellipseRing = (cx: number, cy: number, rx: number, ry: number, lw: number) =>
	minus(ellipse(cx, cy, rx, ry), ellipse(cx, cy, rx - lw, ry - lw))

// ---------- Arco ----------

// S[i] = round(sin(i°)·16384); las direcciones apuntan con y hacia abajo
export const ARC_SIN: readonly number[] = Array.from({ length: 360 }, (_, i) =>
	Math.floor(Math.sin((i * Math.PI) / 180) * 16384 + 0.5),
)
const direction = (deg: number): Point => {
	const i = ((deg % 360) + 360) % 360
	return [ARC_SIN[(i + 90) % 360]!, ARC_SIN[i]!]
}

// Corte del rayo `d` con la elipse de radios DOBLADOS (rx,ry), redondeado; doubles en este orden exacto
function onEllipse([c, s]: Point, rx: number, ry: number): Point {
	if (rx <= 0 || ry <= 0) return [0, 0]
	const k = (rx * ry) / Math.sqrt(c * c * (ry * ry) + s * s * (rx * rx))
	return [Math.floor(c * k + 0.5), Math.floor(s * k + 0.5)]
}

export interface Arc {
	cx: number
	cy: number
	rx: number
	ry: number
	start: number
	end: number
	ccw: boolean
}

// `fill` (cuña o segmento) y `stroke` (anillo ∩ sector) del arco; undefined si el barrido es 0
export function arc({ cx, cy, rx, ry, start, end, ccw }: Arc, lw: number, chord: boolean, round: boolean) {
	const [from, to] = ccw ? [end, start] : [start, end]
	const delta = to - from
	if (delta === 0) return undefined
	const disc = ellipse(cx, cy, rx, ry)
	const ring = ellipseRing(cx, cy, rx, ry, lw)
	if (Math.abs(delta) >= 360) return { fill: disc, stroke: ring }
	const sweep = ((delta % 360) + 360) % 360
	const A = direction(from)
	const B = direction(to)
	const inSector = (ux: number, uy: number) =>
		sweep <= 180
			? A[0] * uy - A[1] * ux >= 0 && ux * B[1] - uy * B[0] >= 0
			: !(B[0] * uy - B[1] * ux >= 0 && ux * A[1] - uy * A[0] >= 0)
	const u = (px: number, py: number): Point => [2 * px + 1 - 2 * cx, 2 * py + 1 - 2 * cy]
	const sector = (s: Shape): Shape => ({ ...s, has: (px, py) => s.has(px, py) && inSector(...u(px, py)) })

	let area = sector(disc)
	if (chord) {
		const P = onEllipse(A, 2 * rx, 2 * ry)
		const Q = onEllipse(B, 2 * rx, 2 * ry)
		const beyond = (ux: number, uy: number) => (Q[0] - P[0]) * (uy - P[1]) - (Q[1] - P[1]) * (ux - P[0]) <= 0
		// barrido ≤180: el segmento está dentro de la cuña; >180: es todo lo de ese lado de la cuerda
		const base = sweep <= 180 ? area : disc
		area = { ...disc, has: (px, py) => base.has(px, py) && beyond(...u(px, py)) }
	}

	let stroke = sector(ring)
	if (round && lw > 0) {
		// «aproximado» (§5): un disco de diámetro lw en el centro del trazo, en cada extremo
		const caps = [A, B].map((d) => onEllipse(d, 2 * rx - lw, 2 * ry - lw))
		const body = stroke
		const half = Math.ceil(lw / 2)
		stroke = {
			x0: cx - rx - half,
			y0: cy - ry - half,
			x1: cx + rx + half,
			y1: cy + ry + half,
			has: (px, py) => {
				const [ux, uy] = u(px, py)
				return body.has(px, py) || caps.some(([x, y]) => (ux - x) ** 2 + (uy - y) ** 2 <= lw * lw)
			},
		}
	}
	return { fill: area, stroke }
}

// ---------- Línea ----------

// Aquí los extremos son CENTROS de píxel (2v+1). Banda semiabierta −lw/2 ≤ d < lw/2 con 0 ≤ dot ≤ L², en
// coordenadas dobladas relativas al primer extremo. cross² puede pasar de 2^53, pero solo cuando es enormemente
// mayor que lw²·L² (≤ 6e11): la comparación en double sigue siendo exacta donde importa.
function inBand(vx: number, vy: number, wx: number, wy: number, lw: number): boolean {
	const len = vx * vx + vy * vy
	const dot = vx * wx + vy * wy
	if (dot < 0 || dot > len) return false
	const cross = vx * wy - vy * wx
	const c2 = cross * cross
	const limit = lw * lw * len
	return cross >= 0 ? c2 < limit : c2 <= limit
}

export function line(
	x1: number,
	y1: number,
	x2: number,
	y2: number,
	lw: number,
	round: boolean,
	dash?: readonly [number, number],
): Shape {
	if (lw <= 0) return EMPTY
	const major = Math.abs(x2 - x1) >= Math.abs(y2 - y1)
	const dashed = (px: number, py: number) =>
		!dash || Math.abs(major ? px - x1 : py - y1) % (dash[0] + dash[1]) < dash[0]
	const vx = 2 * (x2 - x1)
	const vy = 2 * (y2 - y1)
	if (vx === 0 && vy === 0) {
		const x = x1 - Math.floor((lw - 1) / 2)
		const y = y1 - Math.floor((lw - 1) / 2)
		return rect(x, y, lw, lw, 0)
	}
	const lw2 = lw * lw
	return {
		x0: Math.min(x1, x2) - lw,
		y0: Math.min(y1, y2) - lw,
		x1: Math.max(x1, x2) + lw + 1,
		y1: Math.max(y1, y2) + lw + 1,
		has(px, py) {
			const wx = 2 * (px - x1)
			const wy = 2 * (py - y1)
			const caps = round && (wx * wx + wy * wy <= lw2 || (wx - vx) ** 2 + (wy - vy) ** 2 <= lw2)
			return (inBand(vx, vy, wx, wy, lw) || caps) && dashed(px, py)
		},
	}
}

// ---------- Polígonos ----------

// Relleno par-impar de todos los anillos (se cierran solos). Cruce exacto y semiabierto como rect:
// un centro sobre el borde izquierdo/superior entra, sobre el derecho/inferior no.
export function fillPolygon(rings: readonly (readonly Point[])[], W: number, H: number, plot: Plot) {
	const edges: [Point, Point][] = []
	let top = Infinity
	let bottom = -Infinity
	for (const ring of rings)
		ring.forEach((a, i) => {
			edges.push([a, ring[(i + 1) % ring.length]!])
			top = Math.min(top, a[1])
			bottom = Math.max(bottom, a[1])
		})
	const cuts: number[] = []
	for (let py = Math.max(top, 0); py < Math.min(bottom, H); py++) {
		const yc = 2 * py + 1
		cuts.length = 0
		for (const [[ax, ay], [bx, by]] of edges) {
			const y0 = 2 * ay
			const y1 = 2 * by
			if (!((y0 <= yc && yc < y1) || (y1 <= yc && yc < y0))) continue
			// cruce = n/d; primer píxel cuyo centro NO queda a su izquierda
			let d = y1 - y0
			let n = 2 * ax * d + (yc - y0) * 2 * (bx - ax)
			if (d < 0) [n, d] = [-n, -d]
			cuts.push(Math.ceil((n - d) / (2 * d)))
		}
		cuts.sort((a, b) => a - b)
		for (let i = 0; i + 1 < cuts.length; i += 2)
			for (let px = Math.max(cuts[i]!, 0); px < Math.min(cuts[i + 1]!, W); px++) plot(px, py)
	}
}

export type Segment = [a: Point, b: Point]

// Trazo de poly/path: por segmento, la banda de `line` más un disco |C−V|² < lw² (estricto) en cada extremo;
// un segmento degenerado es solo el disco. `seen` evita mezclar dos veces un píxel.
export function stroke(segments: readonly Segment[], lw: number, W: number, H: number, seen: Uint8Array, plot: Plot) {
	if (lw <= 0) return
	seen.fill(0)
	const lw2 = lw * lw
	for (const [[ax, ay], [bx, by]] of segments) {
		const vx = 2 * (bx - ax)
		const vy = 2 * (by - ay)
		const x1 = Math.min(Math.max(ax, bx) + lw + 1, W)
		const y1 = Math.min(Math.max(ay, by) + lw + 1, H)
		for (let py = Math.max(Math.min(ay, by) - lw, 0); py < y1; py++)
			for (let px = Math.max(Math.min(ax, bx) - lw, 0); px < x1; px++) {
				if (seen[py * W + px]) continue
				const wx = 2 * (px - ax)
				const wy = 2 * (py - ay)
				const inside = wx * wx + wy * wy < lw2 || (wx - vx) ** 2 + (wy - vy) ** 2 < lw2 || inBand(vx, vy, wx, wy, lw)
				if (!inside) continue
				seen[py * W + px] = 1
				plot(px, py)
			}
	}
}

export const segmentsOf = (points: readonly Point[], closed: boolean): Segment[] => {
	const out: Segment[] = []
	for (let i = 1; i < points.length; i++) out.push([points[i - 1]!, points[i]!])
	if (closed && points.length > 1) out.push([points[points.length - 1]!, points[0]!])
	return out
}

// ---------- path ----------

// Punto i de 24 en una Bézier: floor((Σ coef·p + den/2) / den) con coeficientes enteros
export function bezier(p: readonly Point[], i: number): Point {
	const j = 24 - i
	const coef = p.length === 3 ? [j * j, 2 * i * j, i * i] : [j * j * j, 3 * i * j * j, 3 * i * i * j, i * i * i]
	const den = p.length === 3 ? 576 : 13824
	const at = (axis: 0 | 1) => Math.floor((coef.reduce((s, c, k) => s + c * p[k]![axis], 0) + den / 2) / den)
	return [at(0), at(1)]
}

// Cada subtrazado, ya aplanado, como lista de puntos
export function flatten(commands: readonly PathCommand[]): Point[][] {
	const subpaths: Point[][] = []
	let current: Point[] = []
	for (const { op, p } of commands) {
		const last = current[current.length - 1]!
		if (op === 'M') subpaths.push((current = [p[0]!]))
		else if (op === 'L') current.push(p[0]!)
		else if (op === 'Z') {
			current.push(p[0]!)
			// tras Z se puede seguir dibujando desde el punto de partida sin M
			subpaths.push((current = [p[0]!]))
		} else for (let i = 1; i <= 24; i++) current.push(bezier([last, ...p], i))
	}
	return subpaths
}
