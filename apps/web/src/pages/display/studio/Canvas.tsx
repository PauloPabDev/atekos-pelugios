import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { createEngine, type AssetInput, type TemplateV2 } from '@atekos/shared/v2'
import { paintFrame } from '../EnginePreview'
import {
	addElement,
	addLayer,
	boundsOf,
	hitTest,
	itemsOf,
	layerOffset,
	layerOrder,
	moveElement,
	paint,
	removeElement,
	setElement,
	shapeElement,
	stroke,
	translate,
	type Point,
	type ShapeTool,
} from './model'
import type { Selection } from './Panels'

export type Tool = 'select' | 'pencil' | 'eraser' | ShapeTool
export type Brush = { color: string; filled: boolean; scale: number; asset: string }

type Drag = {
	key: string
	start: Point
	last: Point
	doc: TemplateV2
	layer: string
	index: number | null
}

const ARROWS: Record<string, [number, number]> = {
	ArrowLeft: [-1, 0],
	ArrowRight: [1, 0],
	ArrowUp: [0, -1],
	ArrowDown: [0, 1],
}

let drags = 0

// El lienzo quieto (t = 0) donde se dibuja y se mueve con el ratón. `doc` es una plantilla válida.
export function Canvas({
	doc,
	assets,
	tool,
	brush,
	zoom,
	selection,
	select,
	commit,
	onPlaced,
}: {
	doc: TemplateV2
	assets: Record<string, AssetInput>
	tool: Tool
	brush: Brush
	zoom: number
	selection: Selection
	select: (s: Selection) => void
	commit: (t: TemplateV2, key?: string) => void
	onPlaced: () => void
}) {
	const canvas = useRef<HTMLCanvasElement>(null)
	const drag = useRef<Drag>(null)
	const [note, setNote] = useState('')
	const [w, h] = doc.screen?.rot === 90 || doc.screen?.rot === 270 ? [320, 172] : [172, 320]

	useEffect(() => paintFrame(canvas.current, createEngine(doc, { assets })), [doc, assets])
	const box = useMemo(
		() =>
			selection.layer && selection.element !== null ? boundsOf(doc, selection.layer, selection.element, assets) : null,
		[doc, assets, selection],
	)

	const point = (e: PointerEvent): Point => {
		const r = e.currentTarget.getBoundingClientRect()
		return {
			x: Math.floor(((e.clientX - r.left) * w) / (r.width || w)),
			y: Math.floor(((e.clientY - r.top) * h) / (r.height || h)),
		}
	}
	const local = (d: Pick<Drag, 'doc' | 'layer'>, p: Point): Point => {
		const [x, y] = layerOffset(d.doc, d.layer)
		return { x: p.x - x, y: p.y - y }
	}

	const painting = (d: Drag, points: Point[]) => {
		for (const p of points) {
			const q = local(d, p)
			const r = paint(d.doc, d.layer, d.index, q.x, q.y, tool === 'eraser' ? null : brush.color, brush.scale)
			d.doc = r.t
			d.index = r.index
		}
		commit(d.doc, d.key)
		select({ layer: d.layer, element: d.index })
	}

	const down = (e: PointerEvent<HTMLCanvasElement>) => {
		if (e.button > 0) return
		e.currentTarget.setPointerCapture?.(e.pointerId)
		setNote('')
		const p = point(e)
		const d: Drag = { key: `drag${++drags}`, start: p, last: p, doc, layer: '', index: null }
		if (tool === 'select') {
			const hit = hitTest(doc, p.x, p.y, assets)
			select(hit ? { layer: hit.layer, element: hit.index } : { layer: selection.layer, element: null })
			if (hit) drag.current = { ...d, ...hit }
			return
		}
		let layer = doc.layers.find((l) => l.id === selection.layer)?.id ?? layerOrder(doc).at(-1)?.id
		if (!layer) {
			const added = addLayer(d.doc)
			d.doc = added.t
			layer = added.id
		}
		d.layer = layer
		drag.current = d
		if (tool === 'pencil' || tool === 'eraser') {
			d.index = selection.layer === layer ? selection.element : null
			return painting(d, [p])
		}
		if (tool === 'image' && !brush.asset) {
			drag.current = null
			return setNote('Primero sube o elige una imagen.')
		}
		const q = local(d, p)
		const added = addElement(d.doc, layer, shapeElement(tool, q, q, brush.color, brush.filled, brush.asset))
		d.doc = added.t
		d.index = added.index
		commit(d.doc, d.key)
		select({ layer, element: added.index })
		if (tool === 'text' || tool === 'image') {
			drag.current = null
			onPlaced()
		}
	}

	const move = (e: PointerEvent<HTMLCanvasElement>) => {
		const d = drag.current
		if (!d) return
		const p = point(e)
		if (p.x === d.last.x && p.y === d.last.y) return
		const last = d.last
		d.last = p
		if (tool === 'pencil' || tool === 'eraser') return painting(d, stroke(last, p))
		if (tool === 'select') {
			const [dx, dy] = [p.x - d.start.x, p.y - d.start.y]
			const { skipped } = translate(itemsOf(d.doc, d.layer)[d.index!]!, dx, dy)
			if (skipped.length)
				setNote(`No se mueve en ${skipped.join(', ')}: depende de una expresión o es un trazo; edítalo a la derecha.`)
			return commit(moveElement(d.doc, d.layer, d.index!, dx, dy), d.key)
		}
		const el = shapeElement(tool as ShapeTool, local(d, d.start), local(d, p), brush.color, brush.filled)
		commit(setElement(d.doc, d.layer, d.index!, el), d.key)
	}

	const end = () => (drag.current = null)

	const onKey = (e: KeyboardEvent) => {
		const { layer, element } = selection
		if (!layer || element === null || !itemsOf(doc, layer)[element]) return
		const arrow = ARROWS[e.key]
		if (arrow) {
			const step = e.shiftKey ? 10 : 1
			commit(moveElement(doc, layer, element, arrow[0] * step, arrow[1] * step), `keys-${layer}-${element}`)
		} else if (e.key === 'Delete' || e.key === 'Backspace') {
			commit(removeElement(doc, layer, element))
			select({ layer, element: null })
		} else return
		e.preventDefault()
	}

	return (
		<div className="space-y-2">
			<div className="max-h-[70svh] overflow-auto rounded-xl bg-zinc-900 p-2">
				<div
					tabIndex={0}
					aria-label="Lienzo: las flechas mueven el elemento elegido y Supr lo borra"
					onKeyDown={onKey}
					className="relative mx-auto"
					style={{ width: w * zoom }}
				>
					<canvas
						ref={canvas}
						role="img"
						aria-label="Lienzo de la plantilla"
						className={`block w-full touch-none [image-rendering:pixelated] ${tool === 'select' ? '' : 'cursor-crosshair'}`}
						onPointerDown={down}
						onPointerMove={move}
						onPointerUp={end}
						onPointerCancel={end}
					/>
					{box && (
						<div
							aria-hidden="true"
							className="pointer-events-none absolute outline-1 outline-white outline-dashed [box-shadow:0_0_0_2px_var(--color-brand)]"
							style={{
								left: `${(box.x / w) * 100}%`,
								top: `${(box.y / h) * 100}%`,
								width: `${(box.w / w) * 100}%`,
								height: `${(box.h / h) * 100}%`,
							}}
						/>
					)}
				</div>
			</div>
			<p role="status" className="text-center text-xs text-fg-muted">
				{note || `${w}×${h} px`}
			</p>
		</div>
	)
}
