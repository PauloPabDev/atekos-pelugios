// Verificación independiente de A.2: una segunda implementación, ingenua y distinta (coma flotante, centros en
// p+½, distancias con signo, ángulos con atan2), contra los píxeles que salen del motor completo.
import { describe, expect, it } from 'vitest'
import { createEngine } from './engine'
import { parsePath, type Point } from './path'
import { bezier } from './raster'
import { TemplateSchema, type TemplateV2 } from './schemas'

const EPS = 1e-9
// true/false, o null = en el borde de la tolerancia flotante, no se compara
type Oracle = (x: number, y: number) => boolean | null

const tpl = (items: unknown[], extra: object = {}): TemplateV2 =>
	TemplateSchema.parse({ id: 't', layers: [{ id: 'a', items }], ...extra })

function ink(items: unknown[]) {
	const { w, pixels } = createEngine(tpl(items)).render()
	return (px: number, py: number) => pixels[py * w + px] !== 0
}

// Compara en todo el lienzo; devuelve cuántos píxeles tenían tinta
function compare(element: object, oracle: Oracle) {
	const got = ink([element])
	const wrong: string[] = []
	let painted = 0
	for (let py = 0; py < 320; py++)
		for (let px = 0; px < 172; px++) {
			const want = oracle(px + 0.5, py + 0.5)
			if (got(px, py)) painted++
			if (want !== null && got(px, py) !== want) wrong.push(`${px},${py}`)
		}
	expect(wrong.slice(0, 5), JSON.stringify(element)).toEqual([])
	return painted
}

let seed = 7
const rnd = (lo: number, hi: number) => {
	seed = (seed * 48271) % 2147483647
	return lo + (seed % (hi - lo + 1))
}
const times = (n: number, f: () => void) => {
	for (let i = 0; i < n; i++) f()
}

const roundedRect = (x: number, y: number, w: number, h: number, r: number): Oracle => {
	const q = Math.max(0, Math.min(r, Math.floor(w / 2), Math.floor(h / 2)))
	return (cx, cy) => {
		if (!(cx > x && cx < x + w && cy > y && cy < y + h)) return false
		// distancia al rectángulo interior de los centros de esquina
		const nx = Math.min(Math.max(cx, x + q), x + w - q)
		const ny = Math.min(Math.max(cy, y + q), y + h - q)
		return Math.hypot(cx - nx, cy - ny) <= q + EPS
	}
}
const oval =
	(x: number, y: number, rx: number, ry: number): Oracle =>
	(cx, cy) =>
		rx > 0 && ry > 0 && ((cx - x) / rx) ** 2 + ((cy - y) / ry) ** 2 <= 1 + 1e-12

// banda semiabierta −lw/2 ≤ d < lw/2 entre centros de píxel
const lineOracle = (x1: number, y1: number, x2: number, y2: number, lw: number, round: boolean, dash?: number[]) => {
	const [ax, ay, bx, by] = [x1 + 0.5, y1 + 0.5, x2 + 0.5, y2 + 0.5]
	const len = Math.hypot(bx - ax, by - ay)
	return (cx: number, cy: number) => {
		const d = ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / len
		const along = ((bx - ax) * (cx - ax) + (by - ay) * (cy - ay)) / len
		const band = d >= -lw / 2 - EPS && d < lw / 2 - EPS && along >= -EPS && along <= len + EPS
		const caps = round && (Math.hypot(cx - ax, cy - ay) <= lw / 2 + EPS || Math.hypot(cx - bx, cy - by) <= lw / 2 + EPS)
		if (!band && !caps) return false
		if (!dash) return true
		const k = Math.abs(x2 - x1) >= Math.abs(y2 - y1) ? Math.abs(cx - ax) : Math.abs(cy - ay)
		return Math.round(k) % (dash[0]! + dash[1]!) < dash[0]!
	}
}

// trazo de poly/path: banda de `line` y disco estricto en cada extremo (vértices en el centro del píxel)
const strokeOracle =
	(segments: [Point, Point][], lw: number): Oracle =>
	(cx, cy) =>
		segments.some(([[ax, ay], [bx, by]]) => {
			const disc = (x: number, y: number) => Math.hypot(cx - x - 0.5, cy - y - 0.5) < lw / 2 - EPS
			if (disc(ax, ay) || disc(bx, by)) return true
			return (ax !== bx || ay !== by) && lineOracle(ax, ay, bx, by, lw, false)(cx, cy)
		})

const evenOdd =
	(rings: Point[][]): Oracle =>
	(cx, cy) => {
		let inside = false
		for (const ring of rings)
			ring.forEach(([ax, ay], i) => {
				const [bx, by] = ring[(i + 1) % ring.length]!
				if (ay > cy !== by > cy && cx < ax + ((cy - ay) / (by - ay)) * (bx - ax) - EPS) inside = !inside
			})
		return inside
	}

const closed = (pts: Point[]) => pts.map((p, i): [Point, Point] => [p, pts[(i + 1) % pts.length]!])
const randomPoints = (n: number) => Array.from({ length: n }, (): Point => [rnd(-20, 190), rnd(-20, 340)])

describe('oráculo ingenuo de A.2', () => {
	it('rect con y sin radio, relleno y contorno interior', () => {
		times(60, () => {
			const [x, y, w, h] = [rnd(-30, 150), rnd(-30, 300), rnd(0, 80), rnd(0, 80)]
			const r = rnd(0, 1) ? 0 : rnd(0, 50)
			const lw = rnd(1, 12)
			const outer = roundedRect(x, y, w, h, r)
			compare({ type: 'rect', x, y, w, h, r, fill: '#fff' }, outer)
			const inner = roundedRect(x + lw, y + lw, w - 2 * lw, h - 2 * lw, Math.max(r - lw, 0))
			const hollow = w - 2 * lw > 0 && h - 2 * lw > 0
			compare({ type: 'rect', x, y, w, h, r, lw }, (a, b) => outer(a, b)! && !(hollow && inner(a, b)))
		})
	})

	it('círculo y elipse, rellenos y en anillo', () => {
		times(60, () => {
			const [x, y, rx] = [rnd(-10, 180), rnd(-10, 330), rnd(0, 60)]
			const circle = rnd(0, 1) === 0
			const ry = circle ? rx : rnd(0, 60)
			const lw = rnd(1, 10)
			const shape = circle ? { type: 'circle', x, y, r: rx } : { type: 'ellipse', x, y, rx, ry }
			compare({ ...shape, fill: '#fff' }, oval(x, y, rx, ry))
			const outer = oval(x, y, rx, ry)
			const inner = oval(x, y, rx - lw, ry - lw)
			compare({ ...shape, color: '#fff', lw }, (a, b) => outer(a, b)! && !inner(a, b))
		})
	})

	// Sector con atan2; a menos de 0,05° de un radio no se compara (la tabla de 2^14 redondea)
	const sector = (x: number, y: number, start: number, end: number, ccw: boolean): Oracle => {
		const [from, to] = ccw ? [end, start] : [start, end]
		const delta = to - from
		if (delta === 0) return () => false
		if (Math.abs(delta) >= 360) return () => true
		const sweep = ((delta % 360) + 360) % 360
		return (cx, cy) => {
			const angle = (Math.atan2(cy - y, cx - x) * 180) / Math.PI
			const rel = (((angle - from) % 360) + 360) % 360
			if (Math.min(rel, 360 - rel, Math.abs(rel - sweep)) < 0.05) return null
			return rel < sweep
		}
	}

	it('arco: todos los cuadrantes, ccw, anillo y cuña', () => {
		let painted = 0
		times(120, () => {
			const [x, y, rx] = [rnd(40, 130), rnd(60, 260), rnd(5, 60)]
			const ry = rnd(0, 2) ? rx : rnd(5, 60)
			const [start, end, ccw, lw] = [rnd(-360, 360), rnd(-360, 360), rnd(0, 1) === 1, rnd(1, 9)]
			const sec = sector(x, y, start, end, ccw)
			const and =
				(a: Oracle): Oracle =>
				(cx, cy) => {
					if (!a(cx, cy)) return false
					return sec(cx, cy)
				}
			const outer = oval(x, y, rx, ry)
			const inner = oval(x, y, rx - lw, ry - lw)
			const radii = rx === ry ? { r: rx } : { rx, ry }
			const base = { type: 'arc', x, y, ...radii, start, end, ccw }
			painted += compare(
				{ ...base, color: '#fff', lw },
				and((a, b) => outer(a, b)! && !inner(a, b)),
			)
			painted += compare({ ...base, fill: '#fff', color: 'none' }, and(outer))
		})
		expect(painted).toBeGreaterThan(10000)
	})

	it('arco con cuerda: segmento circular y elíptico', () => {
		times(80, () => {
			const [x, y, rx] = [rnd(40, 130), rnd(60, 260), rnd(10, 60)]
			const ry = rnd(0, 1) ? rx : rnd(10, 60)
			const start = rnd(0, 359)
			const end = start + rnd(20, 340)
			// punto de corte del rayo con la elipse
			const at = (deg: number): Point => {
				const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)]
				const k = 1 / Math.hypot(c / rx, s / ry)
				return [x + c * k, y + s * k]
			}
			const [p, q] = [at(start), at(end)]
			const outer = oval(x, y, rx, ry)
			compare({ type: 'arc', x, y, rx, ry, start, end, chord: true, fill: '#fff', color: 'none' }, (cx, cy) => {
				if (!outer(cx, cy)) return false
				const d = ((q[0] - p[0]) * (cy - p[1]) - (q[1] - p[1]) * (cx - p[0])) / Math.hypot(q[0] - p[0], q[1] - p[1])
				return Math.abs(d) < 0.3 ? null : d < 0
			})
		})
	})

	it('líneas: ocho octantes, varios grosores, cap y dash', () => {
		const octants: Point[] = [[30, 12], [12, 30], [-12, 30], [-30, 12], [-30, -12], [-12, -30], [12, -30], [30, -12], [30, 0], [0, 30], [-30, 0], [0, -30], [25, 25], [-25, 25]] // prettier-ignore
		for (const [dx, dy] of octants)
			for (const lw of [1, 2, 3, 4, 7, 16])
				for (const cap of ['butt', 'round']) {
					const dash: [number, number] | undefined = lw % 2 ? [4, 3] : undefined
					const e = { type: 'line', x1: 80, y1: 160, x2: 80 + dx, y2: 160 + dy, lw, cap, ...(dash && { dash }) }
					expect(compare(e, lineOracle(80, 160, 80 + dx, 160 + dy, lw, cap === 'round', dash))).toBeGreaterThan(0)
				}
		times(100, () => {
			const [[x1, y1], [x2, y2]] = randomPoints(2) as [Point, Point]
			const lw = rnd(1, 32)
			compare({ type: 'line', x1, y1, x2, y2, lw }, lineOracle(x1, y1, x2, y2, lw, false))
		})
	})

	it('línea degenerada = cuadrado lw×lw; lw 0 no dibuja', () => {
		for (const lw of [1, 2, 5, 6]) {
			const x = 50 - Math.floor((lw - 1) / 2)
			const e = { type: 'line', x1: 50, y1: 50, x2: 50, y2: 50, lw }
			expect(compare(e, roundedRect(x, x, lw, lw, 0))).toBe(lw * lw)
		}
		expect(compare({ type: 'line', x1: 1, y1: 1, x2: 40, y2: 9, lw: 0 }, () => false)).toBe(0)
	})

	it('polígonos: relleno par-impar (cóncavos y autointersecados)', () => {
		times(120, () => {
			const pts = randomPoints(rnd(3, 9))
			compare({ type: 'poly', pts, fill: '#fff', color: 'none' }, evenOdd([pts]))
		})
	})

	it('trazo de poly: filas exactas en tramos axiales; degenerado = disco', () => {
		for (const [lw, rows] of [
			[1, 1],
			[2, 2],
			[3, 3],
			[4, 4],
			[8, 8],
		] as const) {
			const got = ink([
				{
					type: 'poly',
					pts: [
						[20, 100],
						[60, 100],
					],
					closed: false,
					lw,
				},
			])
			expect(Array.from({ length: 320 }, (_, y) => got(40, y)).filter(Boolean)).toHaveLength(rows)
		}
		for (const [lw, n] of [
			[1, 1],
			[2, 1],
			[3, 9],
			[4, 9],
		] as const)
			expect(
				compare(
					{
						type: 'poly',
						pts: [
							[50, 50],
							[50, 50],
						],
						lw,
					},
					strokeOracle(
						[
							[
								[50, 50],
								[50, 50],
							],
						],
						lw,
					),
				),
			).toBe(n)
	})

	it('trazo de poly contra el oráculo', () => {
		times(60, () => {
			const pts = randomPoints(rnd(2, 6))
			const lw = rnd(1, 8)
			const open = rnd(0, 1) === 1
			compare({ type: 'poly', pts, lw, closed: !open }, strokeOracle(open ? closed(pts).slice(0, -1) : closed(pts), lw))
		})
	})

	// Bézier en coma flotante, redondeada como floor(v+½)
	const curve = (p: Point[]): Point[] =>
		Array.from({ length: 24 }, (_, n) => {
			const t = (n + 1) / 24
			let q = p.map((v) => [...v] as Point)
			while (q.length > 1)
				q = q.slice(1).map((v, i): Point => [q[i]![0] + (v[0] - q[i]![0]) * t, q[i]![1] + (v[1] - q[i]![1]) * t])
			return [Math.floor(q[0]![0] + 0.5 + 1e-7), Math.floor(q[0]![1] + 0.5 + 1e-7)]
		})

	it('bézier de 24 tramos contra de Casteljau', () => {
		times(300, () => {
			const p = randomPoints(rnd(0, 1) ? 3 : 4)
			expect(Array.from({ length: 24 }, (_, i) => bezier(p, i + 1))).toEqual(curve(p))
			expect(bezier(p, 0)).toEqual(p[0])
		})
	})

	it('path: curvas y huecos (subtrazado interior)', { timeout: 30_000 }, () => {
		times(12, () => {
			const [a, b, c, d] = randomPoints(4) as [Point, Point, Point, Point]
			const s = ([x, y]: Point) => `${x} ${y}`
			const hole: Point[] = randomPoints(3)
			const path = `M${s(a)} Q${s(b)} ${s(c)} C${s(d)} ${s(a)} ${s(b)} Z M${s(hole[0]!)} L${s(hole[1]!)} ${s(hole[2]!)} Z`
			const main = [a, ...curve([a, b, c]), ...curve([c, d, a, b])]
			compare({ type: 'path', d: path, fill: '#fff', color: 'none' }, evenOdd([main, hole]))
			const segments = [main, hole].flatMap(closed)
			compare({ type: 'path', d: path, lw: 3 }, strokeOracle(segments, 3))
		})
	})

	it('parsePath: relativos, H/V, implícitos, Z y error', () => {
		const { commands } = parsePath('m10,10 5 0 h5 v-3 l1 1 2 2 z l3 0')
		expect(commands.map((c) => [c.op, c.p.at(-1)])).toEqual([
			['M', [10, 10]],
			['L', [15, 10]],
			['L', [20, 10]],
			['L', [20, 7]],
			['L', [21, 8]],
			['L', [23, 10]],
			['Z', [10, 10]],
			['L', [13, 10]],
		])
		// se redondea cada número antes de acumular
		expect(parsePath('M0.5 0 l1.5 0 l1.4 0').commands.map((c) => c.p[0]![0])).toEqual([1, 3, 4])
		expect(parsePath('L1 1')).toMatchObject({ commands: [], error: expect.any(String) })
		expect(parsePath('M1 1 L2 2 A 3').commands).toHaveLength(2)
	})

	it('sprite, pixels e image: píxel a píxel con scale', () => {
		const e = { type: 'sprite', x: -3, y: 4, scale: 3, pal: { '#': '#fff' }, rows: ['#.#', ' ##'] }
		const rows = ['#.#', ' ##']
		const want = (cx: number, cy: number) => rows[Math.floor((cy - 4) / 3)]?.[Math.floor((cx + 3) / 3)] === '#'
		expect(compare(e, want)).toBeGreaterThan(0)
		const pts = [[0, 0], [171, 319], [-1, 5], [5, 320], [9, 9]] // prettier-ignore
		expect(compare({ type: 'pixels', pts }, (x, y) => pts.some(([a, b]) => a === x - 0.5 && b === y - 0.5))).toBe(3)
	})
})
