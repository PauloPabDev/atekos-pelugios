// Operaciones del editor visual sobre la plantilla (puras: devuelven una copia). El dibujo y el «qué hay bajo el
// ratón» salen del motor de referencia, así que valen con expresiones, repeat, texto y giro sin reimplementar nada.
import {
	ID,
	compileExpr,
	createEngine,
	createScope,
	evalExpr,
	toInt,
	toNumber,
	type Action,
	type AssetInput,
	type TemplateV2,
	type Value,
} from '@atekos/shared/v2'

export type Obj = Record<string, unknown>
export type Layer = TemplateV2['layers'][number]
type Assets = Record<string, AssetInput>

export const BLANK: TemplateV2 = {
	id: 'nueva-plantilla',
	screen: { rot: 90, bg: '#000000' },
	vars: {},
	layers: [{ id: 'capa1', items: [] }],
}

// ¿Tiene la forma mínima para enseñar capas y elementos? (puede no ser válida todavía)
export const isDoc = (v: unknown): v is TemplateV2 => {
	const layers = (v as TemplateV2 | null)?.layers
	return Array.isArray(layers) && layers.every((l) => !!l && typeof l.id === 'string' && Array.isArray(l.items))
}

const edit = (t: TemplateV2, fn: (d: TemplateV2) => void) => {
	const d = structuredClone(t)
	fn(d)
	return d
}
const layerOf = (t: TemplateV2, id: string) => t.layers.find((l) => l.id === id)
export const itemsOf = (t: TemplateV2, id: string) => (layerOf(t, id)?.items ?? []) as unknown as Obj[]

// Recorre todas las listas de acciones (reglas, funciones y anidadas); `fn` devuelve null para quitar una
function mapActions(t: TemplateV2, fn: (a: Obj) => Obj | null) {
	const walk = (list: Action[]): Action[] =>
		list.flatMap((a) => {
			const next = fn(a as unknown as Obj)
			if (!next) return []
			for (const k of ['do', 'then', 'else']) if (Array.isArray(next[k])) next[k] = walk(next[k] as Action[])
			return [next as unknown as Action]
		})
	for (const r of t.rules ?? []) r.do = walk(r.do)
	for (const [name, list] of Object.entries(t.functions ?? {})) t.functions![name] = walk(list)
}

// ---------- Capas ----------

// De abajo arriba, como se pintan: por z literal (o el índice) y luego por posición en el arreglo
export function layerOrder(t: TemplateV2): Layer[] {
	const z = (l: Layer, i: number) => (typeof l.z === 'number' ? l.z : i)
	return t.layers
		.map((l, i) => [l, z(l, i), i] as const)
		.sort((a, b) => a[1] - b[1] || a[2] - b[2])
		.map(([l]) => l)
}

export function freeId(taken: readonly string[], base: string) {
	let n = 1
	while (taken.includes(`${base}${n}`)) n++
	return `${base}${n}`
}

export function addLayer(t: TemplateV2) {
	const id = freeId(
		t.layers.map((l) => l.id),
		'capa',
	)
	// con z literales en las demás, la nueva (sin z, o sea su índice) podría quedar debajo
	const top = Math.max(-1, ...t.layers.map((l) => (typeof l.z === 'number' ? l.z : -1)))
	const z = top >= t.layers.length ? { z: top + 1 } : {}
	return { t: edit(t, (d) => void d.layers.push({ id, ...z, items: [] })), id }
}

// Mueve la capa a la posición `to` del orden de pintado (0 = abajo). El orden queda en el arreglo, sin z literales
export function moveLayer(t: TemplateV2, id: string, to: number) {
	return edit(t, (d) => {
		const order = layerOrder(d)
		const from = order.findIndex((l) => l.id === id)
		if (from < 0) return
		const [layer] = order.splice(from, 1)
		order.splice(Math.max(0, Math.min(to, order.length)), 0, layer!)
		for (const l of order) if (typeof l.z === 'number') delete l.z
		d.layers = order
	})
}

// null si el nombre no vale o ya existe; las reglas que nombraban la capa siguen apuntando a ella
export function renameLayer(t: TemplateV2, from: string, to: string) {
	if (!ID.test(to) || (to !== from && layerOf(t, to))) return null
	return edit(t, (d) => {
		layerOf(d, from)!.id = to
		mapActions(d, (a) => {
			for (const k of ['front', 'back', 'z']) if (a[k] === from) a[k] = to
			if (Array.isArray(a.cycle)) a.cycle = a.cycle.map((c) => (c === from ? to : c))
			return a
		})
	})
}

export function deleteLayer(t: TemplateV2, id: string) {
	return edit(t, (d) => {
		d.layers = d.layers.filter((l) => l.id !== id)
		mapActions(d, (a) => {
			if (a.front === id || a.back === id || a.z === id) return null
			if (Array.isArray(a.cycle)) {
				a.cycle = a.cycle.filter((c) => c !== id)
				if ((a.cycle as string[]).length < 2) return null
			}
			return a
		})
	})
}

export const toggleLayer = (t: TemplateV2, id: string) =>
	edit(t, (d) => {
		const l = layerOf(d, id)!
		if (l.show === false) delete l.show
		else l.show = false
	})

// Fija (o quita, con undefined) propiedades de una capa o de un elemento
const assign = (o: Obj, patch: Obj) => {
	for (const [k, v] of Object.entries(patch))
		if (v === undefined) delete o[k]
		else o[k] = v
}
export const setLayer = (t: TemplateV2, id: string, patch: Obj) =>
	edit(t, (d) => assign(layerOf(d, id) as unknown as Obj, patch))

// ---------- Elementos ----------

export const addElement = (t: TemplateV2, layer: string, el: Obj) => ({
	t: edit(t, (d) => void itemsOf(d, layer).push(el)),
	index: itemsOf(t, layer).length,
})
export const setElement = (t: TemplateV2, layer: string, i: number, patch: Obj) =>
	edit(t, (d) => assign(itemsOf(d, layer)[i]!, patch))
export const removeElement = (t: TemplateV2, layer: string, i: number) =>
	edit(t, (d) => void itemsOf(d, layer).splice(i, 1))
export const duplicateElement = (t: TemplateV2, layer: string, i: number) =>
	edit(t, (d) => void itemsOf(d, layer).splice(i + 1, 0, structuredClone(itemsOf(d, layer)[i]!)))
export function reorderElement(t: TemplateV2, layer: string, i: number, to: number) {
	const n = itemsOf(t, layer).length
	if (to < 0 || to >= n) return t
	return edit(t, (d) => {
		const items = itemsOf(d, layer)
		items.splice(to, 0, ...items.splice(i, 1))
	})
}

// Los ejes que dependen de una expresión no se tocan: se devuelven en `skipped`
export function translate(el: Obj, dx: number, dy: number): { el: Obj; skipped: string[] } {
	const out = { ...el }
	const skipped: string[] = []
	const shift = (k: string, d: number) => {
		if (!d) return
		const v = out[k] ?? 0
		if (typeof v === 'number') out[k] = v + d
		else skipped.push(k)
	}
	if (el.type === 'line')
		for (const [k, d] of [
			['x1', dx],
			['y1', dy],
			['x2', dx],
			['y2', dy],
		] as const)
			shift(k, d)
	else if (el.type === 'pixels' || el.type === 'poly')
		out.pts = (el.pts as [number, number][]).map(([x, y]) => [x + dx, y + dy])
	else if (el.type === 'path') skipped.push('d')
	else {
		shift('x', dx)
		shift('y', dy)
	}
	return { el: out, skipped }
}

export const moveElement = (t: TemplateV2, layer: string, i: number, dx: number, dy: number) =>
	edit(t, (d) => void (itemsOf(d, layer)[i] = translate(itemsOf(d, layer)[i]!, dx, dy).el))

// Desplazamiento actual de una capa (sus x,y pueden ser expresiones)
export function layerOffset(t: TemplateV2, id: string): [number, number] {
	const layer = layerOf(t, id)
	const [w, h] = t.screen?.rot === 90 || t.screen?.rot === 270 ? [320, 172] : [172, 320]
	const scope = createScope({ vars: (t.vars ?? {}) as Record<string, Value>, builtins: { $w: w, $h: h } })
	const at = (v: unknown) => {
		if (typeof v !== 'string') return typeof v === 'number' ? v : 0
		const r = compileExpr(v, t.defs)
		return r.ok ? toInt(toNumber(evalExpr(r.expr, scope))) : 0
	}
	return [at(layer?.x), at(layer?.y)]
}

// ---------- Lápiz ----------

const CHARS = '#abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const MAX_SPRITE = 64

// Pinta (o borra, con color null) en el punto (px,py) de la capa. Escribe en el elemento `i` si es un sprite o unos
// píxeles donde quepa; si no, empieza un sprite nuevo con esa escala.
export function paint(
	t: TemplateV2,
	layer: string,
	i: number | null,
	px: number,
	py: number,
	color: string | null,
	scale = 1,
): { t: TemplateV2; index: number | null } {
	const el = i === null ? undefined : itemsOf(t, layer)[i]
	if (el?.type === 'pixels' && (color === null || el.color === color)) {
		const pts = (el.pts as [number, number][]).filter(([x, y]) => x !== px || y !== py)
		if (color !== null) pts.push([px, py])
		if (pts.length >= 1 && pts.length <= 256) return { t: setElement(t, layer, i!, { pts }), index: i }
		if (color === null) return { t, index: i }
	}
	if (el?.type === 'sprite' && [el.x, el.y, el.scale].every((v) => v === undefined || typeof v === 'number')) {
		const s = (el.scale as number) || 1
		const x = (el.x as number) || 0
		const y = (el.y as number) || 0
		const cx = Math.floor((px - x) / s)
		const cy = Math.floor((py - y) / s)
		const rows = (el.rows as string[]).map((r) => [...r])
		const width = Math.max(1, ...rows.map((r) => r.length))
		const left = Math.max(0, -cx)
		const top = Math.max(0, -cy)
		const w = Math.max(width + left, cx + left + 1)
		const h = Math.max(rows.length + top, cy + top + 1)
		const inside = cx >= 0 && cy >= 0 && cx < width && cy < rows.length
		if (color === null && !inside) return { t, index: i }
		if (w <= MAX_SPRITE && h <= MAX_SPRITE) {
			const pal = { ...(el.pal as Record<string, string>) }
			let ch = '.'
			if (color !== null) {
				const found = Object.keys(pal).find((k) => pal[k]!.toLowerCase() === color.toLowerCase())
				const free = [...CHARS].find((c) => !(c in pal))
				if (!found && !free) return { t, index: i }
				ch = found ?? free!
				pal[ch] = color
			}
			const grid = Array.from({ length: h }, (_, r) =>
				Array.from({ length: w }, (_, c) => rows[r - top]?.[c - left] ?? '.'),
			)
			grid[cy + top]![cx + left] = ch
			const patch = { rows: grid.map((r) => r.join('')), pal, x: x - left * s, y: y - top * s }
			return { t: setElement(t, layer, i!, patch), index: i }
		}
	}
	if (color === null) return { t, index: i }
	const added = addElement(t, layer, {
		type: 'sprite',
		x: px - (((px % scale) + scale) % scale),
		y: py - (((py % scale) + scale) % scale),
		...(scale > 1 && { scale }),
		rows: ['#'],
		pal: { '#': color },
	})
	return { t: added.t, index: added.index }
}

export type Point = { x: number; y: number }

// Los puntos de una recta, para que el lápiz no deje huecos al mover rápido
export function stroke(a: Point, b: Point): Point[] {
	const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y), 1)
	return Array.from({ length: n }, (_, k) => ({
		x: Math.round(a.x + ((b.x - a.x) * (k + 1)) / n),
		y: Math.round(a.y + ((b.y - a.y) * (k + 1)) / n),
	}))
}

export type ShapeTool = 'rect' | 'circle' | 'line' | 'text' | 'image'

// El elemento que sale de arrastrar de `a` a `b` (coordenadas de la capa)
export function shapeElement(tool: ShapeTool, a: Point, b: Point, color: string, filled: boolean, asset = ''): Obj {
	const paintWith = filled ? { fill: color } : { color }
	if (tool === 'rect') {
		const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)]
		return { type: 'rect', x, y, w: Math.abs(b.x - a.x) + 1, h: Math.abs(b.y - a.y) + 1, ...paintWith }
	}
	if (tool === 'circle')
		return {
			type: 'circle',
			x: a.x,
			y: a.y,
			r: Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y))),
			...paintWith,
		}
	if (tool === 'line') return { type: 'line', x1: a.x, y1: a.y, x2: b.x, y2: b.y, color }
	if (tool === 'text') return { type: 'text', x: b.x, y: b.y, text: 'Texto', size: 16, color }
	return { type: 'image', asset, x: b.x, y: b.y }
}

// ---------- Qué píxeles ocupa un elemento ----------

const MARK = '#0AF5C8' // un fondo que nadie usa: lo distinto de él lo pintó el elemento
const MARK565 = ((0x0a >> 3) << 11) | ((0xf5 >> 2) << 5) | (0xc8 >> 3)

// El elemento solo, sobre el fondo marca. `showAll`: aunque su `show` (o el de su capa) lo oculte
function isolated(t: TemplateV2, layer: Layer, index: number, assets: Assets, showAll: boolean) {
	const el = { ...(layer.items[index] as unknown as Obj), alpha: 1, erase: false, ...(showAll && { show: true }) }
	const only = { ...layer, opacity: 1, ...(showAll && { show: true }), items: [el] }
	return createEngine(
		{ ...t, screen: { ...t.screen, bg: MARK }, layers: [only as unknown as Layer] },
		{ assets },
	).render()
}

// El elemento de más arriba bajo el punto (coordenadas de la pantalla)
export function hitTest(t: TemplateV2, x: number, y: number, assets: Assets = {}) {
	for (const layer of layerOrder(t).reverse())
		for (let index = layer.items.length - 1; index >= 0; index--) {
			const { w, h, pixels } = isolated(t, layer, index, assets, false)
			if (x >= 0 && y >= 0 && x < w && y < h && pixels[y * w + x] !== MARK565) return { layer: layer.id, index }
		}
	return null
}

// Caja de lo que pinta, para marcar la selección; null si no pinta nada
export function boundsOf(t: TemplateV2, layerId: string, index: number, assets: Assets = {}) {
	const layer = layerOf(t, layerId)
	if (!layer?.items[index]) return null
	const { w, h, pixels } = isolated(t, layer, index, assets, true)
	let [x0, y0, x1, y1] = [w, h, -1, -1]
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++)
			if (pixels[y * w + x] !== MARK565) {
				x0 = Math.min(x0, x)
				x1 = Math.max(x1, x)
				y0 = Math.min(y0, y)
				y1 = y
			}
	return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}
