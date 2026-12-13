import { useRef } from 'react'
import { ELEMENT_TYPES, type ElementType, type TemplateV2 } from '@atekos/shared/v2'
import { Icon } from '../../../components/Icon'
import {
	addElement,
	addLayer,
	deleteLayer,
	duplicateElement,
	itemsOf,
	layerOrder,
	moveLayer,
	removeElement,
	renameLayer,
	reorderElement,
	setElement,
	setLayer,
	toggleLayer,
	type Layer,
	type Obj,
} from './model'

export type Selection = { layer: string | null; element: number | null }
export type PanelProps = {
	doc: TemplateV2
	selection: Selection
	select: (s: Selection) => void
	commit: (t: TemplateV2) => void
	assets: string[]
}

export const TYPE_LABEL: Record<ElementType, string> = {
	pixels: 'Píxeles',
	sprite: 'Sprite',
	line: 'Línea',
	rect: 'Rectángulo',
	circle: 'Círculo',
	ellipse: 'Elipse',
	arc: 'Arco',
	poly: 'Polígono',
	path: 'Trazo',
	text: 'Texto',
	image: 'Imagen',
}

const SMALL = 'btn btn-ghost btn-icon sm:w-7'

export function Layers({ doc, selection, select, commit }: PanelProps) {
	const order = layerOrder(doc)
	const dragged = useRef('')
	return (
		<section className="card" aria-label="Capas">
			<div className="flex items-center justify-between border-b border-line px-3 py-2">
				<h3>Capas</h3>
				<button
					type="button"
					className="btn btn-ghost"
					onClick={() => {
						const r = addLayer(doc)
						commit(r.t)
						select({ layer: r.id, element: null })
					}}
				>
					<Icon name="plus" size={16} />
					Añadir capa
				</button>
			</div>
			{/* La de arriba en la lista es la que se pinta encima, como en un programa de dibujo */}
			<ul className="divide-y divide-line">
				{[...order].reverse().map((l) => {
					const at = order.indexOf(l)
					const hidden = l.show === false
					const byExpr = typeof l.show === 'string'
					return (
						<li
							key={l.id}
							draggable
							onDragStart={(e) => {
								dragged.current = l.id
								e.dataTransfer?.setData('text/plain', l.id) // Firefox no arrastra sin datos
							}}
							onDragOver={(e) => e.preventDefault()}
							onDrop={(e) => {
								e.preventDefault()
								if (dragged.current && dragged.current !== l.id) commit(moveLayer(doc, dragged.current, at))
								dragged.current = ''
							}}
							className={`flex items-center gap-1 px-1 ${selection.layer === l.id ? 'bg-brand-soft' : ''}`}
						>
							<button
								type="button"
								className={SMALL}
								aria-label={`${hidden ? 'Mostrar' : 'Ocultar'} ${l.id}`}
								aria-pressed={!hidden}
								disabled={byExpr}
								title={byExpr ? 'Su visibilidad depende de una expresión' : undefined}
								onClick={() => commit(toggleLayer(doc, l.id))}
							>
								<span className={hidden ? 'opacity-30' : ''}>
									<Icon name="eye" size={16} />
								</span>
							</button>
							<button
								type="button"
								className="min-h-11 min-w-0 flex-1 cursor-pointer truncate text-left font-mono text-sm sm:min-h-9"
								aria-current={selection.layer === l.id}
								onClick={() => select({ layer: l.id, element: null })}
							>
								{l.id}
							</button>
							<button
								type="button"
								className={SMALL}
								aria-label={`Subir capa ${l.id}`}
								disabled={at === order.length - 1}
								onClick={() => commit(moveLayer(doc, l.id, at + 1))}
							>
								↑
							</button>
							<button
								type="button"
								className={SMALL}
								aria-label={`Bajar capa ${l.id}`}
								disabled={at === 0}
								onClick={() => commit(moveLayer(doc, l.id, at - 1))}
							>
								↓
							</button>
							<button
								type="button"
								className={SMALL}
								aria-label={`Borrar capa ${l.id}`}
								onClick={() => {
									commit(deleteLayer(doc, l.id))
									select({ layer: null, element: null })
								}}
							>
								<Icon name="trash" size={16} />
							</button>
						</li>
					)
				})}
			</ul>
		</section>
	)
}

const summary = (el: Obj) =>
	el.type === 'text' ? String(el.text ?? '') : el.type === 'image' ? String(el.asset ?? '') : ''

// Lo mínimo válido de cada tipo, para añadirlo sin ratón
const START: Record<ElementType, Obj> = {
	pixels: { pts: [[10, 10]], color: '#ffffff' },
	sprite: { x: 10, y: 10, rows: ['#'], pal: { '#': '#ffffff' } },
	line: { x1: 10, y1: 10, x2: 60, y2: 10, color: '#ffffff' },
	rect: { x: 10, y: 10, w: 40, h: 30, fill: '#ffffff' },
	circle: { x: 40, y: 40, r: 20, fill: '#ffffff' },
	ellipse: { x: 40, y: 40, rx: 30, ry: 20, fill: '#ffffff' },
	arc: { x: 40, y: 40, r: 20, start: 0, end: 270, color: '#ffffff', lw: 3 },
	poly: {
		pts: [
			[10, 40],
			[30, 10],
			[50, 40],
		],
		fill: '#ffffff',
	},
	path: { d: 'M 10 40 Q 30 0 50 40', color: '#ffffff' },
	text: { x: 10, y: 10, text: 'Texto', size: 16 },
	image: { x: 10, y: 10 },
}

export function Elements({ doc, selection, select, commit, assets }: PanelProps) {
	const layer = selection.layer
	if (!layer || !doc.layers.some((l) => l.id === layer)) return null
	const items = itemsOf(doc, layer)
	const pick = (element: number | null) => select({ layer, element })
	return (
		<section className="card" aria-label="Elementos">
			<div className="space-y-2 border-b border-line px-3 py-2">
				<h3>Elementos de «{layer}»</h3>
				<select
					aria-label="Añadir elemento"
					value=""
					onChange={(e) => {
						const type = e.target.value as ElementType
						const r = addElement(doc, layer, {
							type,
							...START[type],
							...(type === 'image' && { asset: assets[0] ?? 'imagen' }),
						})
						commit(r.t)
						pick(r.index)
					}}
				>
					<option value="" disabled>
						Añadir elemento…
					</option>
					{ELEMENT_TYPES.map((t) => (
						<option key={t} value={t}>
							{TYPE_LABEL[t]}
						</option>
					))}
				</select>
			</div>
			<ul className="max-h-72 divide-y divide-line overflow-y-auto">
				{items
					.map((el, i) => {
						const name = `${TYPE_LABEL[el.type as ElementType] ?? String(el.type)} ${i + 1}`
						return (
							<li key={i} className={`flex items-center gap-1 px-1 ${selection.element === i ? 'bg-brand-soft' : ''}`}>
								<button
									type="button"
									className="min-h-11 min-w-0 flex-1 cursor-pointer truncate px-2 text-left text-sm sm:min-h-9"
									aria-current={selection.element === i}
									onClick={() => pick(i)}
								>
									{name} <span className="text-fg-subtle">{summary(el)}</span>
								</button>
								<button
									type="button"
									className={SMALL}
									aria-label={`Subir ${name}`}
									disabled={i === items.length - 1}
									onClick={() => {
										commit(reorderElement(doc, layer, i, i + 1))
										pick(i + 1)
									}}
								>
									↑
								</button>
								<button
									type="button"
									className={SMALL}
									aria-label={`Bajar ${name}`}
									disabled={i === 0}
									onClick={() => {
										commit(reorderElement(doc, layer, i, i - 1))
										pick(i - 1)
									}}
								>
									↓
								</button>
								<button
									type="button"
									className={SMALL}
									aria-label={`Duplicar ${name}`}
									onClick={() => {
										commit(duplicateElement(doc, layer, i))
										pick(i + 1)
									}}
								>
									<Icon name="copy" size={16} />
								</button>
								<button
									type="button"
									className={SMALL}
									aria-label={`Borrar ${name}`}
									onClick={() => {
										commit(removeElement(doc, layer, i))
										pick(null)
									}}
								>
									<Icon name="trash" size={16} />
								</button>
							</li>
						)
					})
					.reverse()}
			</ul>
		</section>
	)
}

// ---------- Inspector ----------

type Kind = 'value' | 'line' | 'text' | 'color' | 'json' | readonly string[]
type FieldDef = readonly [prop: string, label: string, kind: Kind]

const X: FieldDef = ['x', 'x', 'value']
const Y: FieldDef = ['y', 'y', 'value']
const PAINT: FieldDef[] = [
	['fill', 'Relleno', 'color'],
	['color', 'Color del contorno', 'color'],
	['lw', 'Grosor', 'value'],
]
const COMMON: FieldDef[] = [
	['show', 'Visible (true, false o =expr)', 'value'],
	['alpha', 'Opacidad (0 a 1)', 'value'],
	['erase', 'Hace hueco (true)', 'value'],
	['repeat', 'Repetir', 'value'],
]
const CAP: FieldDef = ['cap', 'Puntas', ['butt', 'round']]
const BY_TYPE: Record<ElementType, FieldDef[]> = {
	pixels: [
		['pts', 'Puntos [[x,y],…]', 'json'],
		['color', 'Color', 'color'],
	],
	sprite: [X, Y, ['scale', 'Escala', 'value'], ['rows', 'Filas', 'json'], ['pal', 'Paleta', 'json']],
	line: [
		['x1', 'x1', 'value'],
		['y1', 'y1', 'value'],
		['x2', 'x2', 'value'],
		['y2', 'y2', 'value'],
		['color', 'Color', 'color'],
		['lw', 'Grosor', 'value'],
		CAP,
		['dash', 'Discontinua [on, off]', 'json'],
	],
	rect: [X, Y, ['w', 'Ancho', 'value'], ['h', 'Alto', 'value'], ['r', 'Radio de esquina', 'value'], ...PAINT],
	circle: [X, Y, ['r', 'Radio', 'value'], ...PAINT],
	ellipse: [X, Y, ['rx', 'Radio x', 'value'], ['ry', 'Radio y', 'value'], ...PAINT],
	arc: [
		X,
		Y,
		['r', 'Radio', 'value'],
		['rx', 'Radio x', 'value'],
		['ry', 'Radio y', 'value'],
		['start', 'Ángulo inicial', 'value'],
		['end', 'Ángulo final', 'value'],
		['ccw', 'Antihorario (true)', 'value'],
		['chord', 'Cerrar con cuerda (true)', 'value'],
		...PAINT,
		CAP,
	],
	poly: [['pts', 'Puntos [[x,y],…]', 'json'], ['closed', 'Cerrado (true o false)', 'value'], ...PAINT],
	path: [['d', 'Trazo SVG', 'text'], ...PAINT],
	text: [
		['text', 'Texto (admite {variable})', 'text'],
		X,
		Y,
		['font', 'Fuente', ['sans', 'mono', 'pixel']],
		['size', 'Tamaño', 'value'],
		['color', 'Color', 'color'],
		['align', 'Alineación', ['left', 'center', 'right']],
		['w', 'Ancho de caja', 'value'],
		['wrap', 'Partir líneas (true)', 'value'],
		['lines', 'Líneas máximas', 'value'],
		['gap', 'Interlineado', 'value'],
		['scroll', 'Desplazamiento (px/s)', 'value'],
	],
	image: [X, Y, ['scale', 'Escala', 'value'], ['frame', 'Fotograma', 'value'], ['flip', 'Voltear', ['x', 'y', 'xy']]],
}
const LAYER_FIELDS: FieldDef[] = [
	X,
	Y,
	['opacity', 'Opacidad (0 a 1)', 'value'],
	['z', 'Orden z', 'value'],
	['show', 'Visible (true, false o =expr)', 'value'],
	['clip', 'Recorte {"type":…}', 'json'],
]

// Lo tecleado → lo que va en la plantilla; si no vale, lo dirá la validación
export function parseProp(kind: Kind, raw: string): unknown {
	if (raw === '') return undefined
	if (kind === 'value') {
		if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw)
		return raw === 'true' ? true : raw === 'false' ? false : raw
	}
	if (kind === 'json')
		try {
			return JSON.parse(raw)
		} catch {
			return raw
		}
	return raw
}

const show = (v: unknown) => (v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v))

// Se escribe libre y se aplica al salir del campo o con Intro: así un número a medio teclear no rompe nada
export function Prop({
	label,
	kind,
	value,
	onCommit,
}: {
	label: string
	kind: Kind
	value: unknown
	onCommit: (v: unknown) => void
}) {
	const text = show(value)
	const done = (raw: string) => {
		if (raw !== text) onCommit(parseProp(kind, raw))
	}
	if (typeof kind !== 'string')
		return (
			<label className="field">
				{label}
				<select value={text} onChange={(e) => done(e.target.value)}>
					<option value="">Por defecto</option>
					{[...new Set([...kind, ...(text ? [text] : [])])].map((o) => (
						<option key={o}>{o}</option>
					))}
				</select>
			</label>
		)
	if (kind === 'json' || kind === 'text')
		return (
			<label className="field col-span-2">
				{label}
				<textarea
					key={text}
					defaultValue={text}
					rows={kind === 'json' ? 3 : 2}
					spellCheck={false}
					onBlur={(e) => done(e.target.value)}
				/>
			</label>
		)
	const input = (
		<input
			key={text}
			defaultValue={text}
			autoComplete="off"
			spellCheck={false}
			onBlur={(e) => done(e.target.value)}
			onKeyDown={(e) => e.key === 'Enter' && done(e.currentTarget.value)}
		/>
	)
	if (kind !== 'color')
		return (
			<label className="field">
				{label}
				{input}
			</label>
		)
	return (
		<div className="col-span-2 flex items-end gap-2">
			<label className="field min-w-0 flex-1">
				{label}
				{input}
			</label>
			<input
				type="color"
				aria-label={`${label}: selector`}
				className="h-11 w-11 shrink-0 sm:h-9"
				value={/^#[0-9a-f]{6}$/i.test(text) ? text : '#000000'}
				onChange={(e) => onCommit(e.target.value)}
			/>
		</div>
	)
}

export function Inspector({ doc, selection, select, commit, assets }: PanelProps) {
	const layer = doc.layers.find((l) => l.id === selection.layer)
	if (!layer) return <p className="text-sm text-fg-muted">Elige una capa o un elemento para ver sus propiedades.</p>
	const el = selection.element === null ? undefined : itemsOf(doc, layer.id)[selection.element]
	const type = el?.type as ElementType | undefined
	const fields = el ? [...(BY_TYPE[type!] ?? []), ...COMMON] : LAYER_FIELDS
	if (type === 'image') fields.unshift(['asset', 'Imagen', assets])
	const target = (el ?? layer) as unknown as Obj

	return (
		<section className="card" aria-label="Propiedades">
			<h3 className="border-b border-line px-3 py-2">
				{el ? `${TYPE_LABEL[type!] ?? type} ${selection.element! + 1}` : 'Capa'}
			</h3>
			{/* key: al cambiar de selección los campos empiezan de cero */}
			<div key={`${layer.id}/${selection.element}`} className="grid grid-cols-2 gap-3 p-3">
				{!el && <LayerName doc={doc} layer={layer} select={select} commit={commit} />}
				{fields.map(([prop, label, kind]) => (
					<Prop
						key={prop}
						label={label}
						kind={kind}
						value={target[prop]}
						onCommit={(v) =>
							commit(
								el
									? setElement(doc, layer.id, selection.element!, { [prop]: v })
									: setLayer(doc, layer.id, { [prop]: v }),
							)
						}
					/>
				))}
			</div>
		</section>
	)
}

function LayerName({ doc, layer, select, commit }: Pick<PanelProps, 'doc' | 'select' | 'commit'> & { layer: Layer }) {
	const rename = (input: HTMLInputElement) => {
		if (input.value === layer.id) return
		const next = renameLayer(doc, layer.id, input.value)
		if (!next) {
			input.value = layer.id
			return
		}
		commit(next)
		select({ layer: input.value, element: null })
	}
	return (
		<label className="field col-span-2">
			Nombre de la capa
			<input
				defaultValue={layer.id}
				autoComplete="off"
				spellCheck={false}
				onBlur={(e) => rename(e.target)}
				onKeyDown={(e) => e.key === 'Enter' && rename(e.currentTarget)}
			/>
			<small>Minúsculas, números, «-» y «_»; no se puede repetir.</small>
		</label>
	)
}

// Lo que no es de ninguna capa
export function TemplateProps({ doc, commit }: Pick<PanelProps, 'doc' | 'commit'>) {
	const screen = (patch: Obj) => {
		const next = { ...doc.screen, ...patch } as Obj
		for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]
		commit({ ...doc, screen: next as TemplateV2['screen'] })
	}
	return (
		<details className="card px-3 py-1" open>
			<summary>Plantilla y pantalla</summary>
			<div className="grid grid-cols-2 gap-3 pb-3">
				<Prop
					label="Id de la plantilla"
					kind="line"
					value={doc.id}
					onCommit={(v) => commit({ ...doc, id: v as string })}
				/>
				<label className="field col-span-2">
					Orientación
					<select value={String(doc.screen?.rot ?? 0)} onChange={(e) => screen({ rot: Number(e.target.value) })}>
						<option value="0">Vertical (0°)</option>
						<option value="90">Horizontal (90°)</option>
						<option value="180">Vertical invertida (180°)</option>
						<option value="270">Horizontal invertida (270°)</option>
					</select>
				</label>
				<Prop label="Fondo" kind="color" value={doc.screen?.bg} onCommit={(v) => screen({ bg: v })} />
				<Prop
					label="Fotogramas por segundo"
					kind="value"
					value={doc.screen?.fps}
					onCommit={(v) => screen({ fps: v })}
				/>
				<Prop
					label="Variables y su valor inicial"
					kind="json"
					value={doc.vars ?? {}}
					onCommit={(v) => commit({ ...doc, vars: v as TemplateV2['vars'] })}
				/>
			</div>
		</details>
	)
}
