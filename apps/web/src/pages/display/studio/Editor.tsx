import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMatch, useNavigate } from 'react-router'
import { canonicalJson, stripUi, validateTemplate, type AssetInput, type TemplateV2 } from '@atekos/shared/v2'
import * as api from '../../../api'
import { Problems } from '../../../components/Problems'
import { Status } from '../../../components/Status'
import { Loading } from '../../../components/ui'
import bici from '../../../examples-v2/bici.json'
import cartel from '../../../examples-v2/cartel.json'
import chat from '../../../examples-v2/chat.json'
import mascota from '../../../examples-v2/mascota.json'
import orbita from '../../../examples-v2/orbita.json'
import pomodoro from '../../../examples-v2/pomodoro.json'
import reloj from '../../../examples-v2/reloj.json'
import tablero from '../../../examples-v2/tablero.json'
import capas from '../../../examples-v2/capas.json'
import flappy from '../../../examples-v2/flappy.json'
import mensaje from '../../../examples-v2/mensaje.json'
import ventas from '../../../examples-v2/ventas.json'
import { useDraft } from '../../../hooks/useDraft'
import { EXPLAIN, fmt } from '../common'
import { EnginePreview, useAssetData } from '../EnginePreview'
import { Canvas, type Brush, type Tool } from './Canvas'
import { BLANK, isDoc } from './model'
import { Elements, Inspector, Layers, TemplateProps, type Selection } from './Panels'

export const EXAMPLES: Record<string, unknown> = {
	ventas,
	mensaje,
	bici,
	flappy,
	capas,
	reloj,
	pomodoro,
	cartel,
	tablero,
	orbita,
	mascota,
	chat,
}
const HISTORY = 100

const TOOLS: [Tool, string][] = [
	['select', 'Seleccionar'],
	['pencil', 'Lápiz'],
	['eraser', 'Borrador'],
	['rect', 'Rectángulo'],
	['circle', 'Círculo'],
	['line', 'Línea'],
	['text', 'Texto'],
	['image', 'Imagen'],
]

// Una plantilla nueva no pisa una guardada: si el id ya existe, se le añade un número
function fresh(t: TemplateV2, taken: { id: string }[]): TemplateV2 {
	let id = t.id
	for (let n = 2; taken.some((s) => s.id === id); n++) id = `${t.id}-${n}`
	return { ...t, id }
}

const tab = (on: boolean) => (on ? 'btn btn-primary' : 'btn btn-secondary')

// /plantillas edita la activa; /plantillas/<id>, una guardada; /plantillas/nueva, una en blanco
export function EditorPage({ d }: { d: api.DisplayDetailV2 }) {
	const id = useMatch('/displays/:deviceId/plantillas/:templateId')?.params.templateId
	const saved = id && id !== 'nueva' && id !== d.template.id ? id : ''
	const query = useQuery({
		queryKey: ['display-template', d.deviceId, saved],
		queryFn: () => api.getSavedTemplate(d.deviceId, saved),
		enabled: !!saved,
	})
	const blank = useMemo(() => fresh(BLANK, d.templates), [d.templates])
	const initial = id === 'nueva' ? blank : saved ? query.data : d.template

	if (!initial)
		return query.error ? <Problems lines={api.errorLines(query.error)} /> : <Loading text="Cargando la plantilla…" />
	const path = `/displays/${d.deviceId}/plantillas${id ? `/${id}` : ''}`
	return <Editor key={path} d={d} initial={initial} draftKey={path} />
}

/** Cuando se edita una plantilla de la biblioteca: no hay pantalla, se guarda en otro sitio. */
type Standalone = { data: Record<string, AssetInput>; save: (t: TemplateV2) => Promise<unknown> }

export function Editor({
	d,
	initial,
	draftKey,
	library,
}: {
	d: api.DisplayDetailV2
	initial: TemplateV2
	draftKey: string
	library?: Standalone
}) {
	const qc = useQueryClient()
	const navigate = useNavigate()
	const initialText = useMemo(() => fmt(initial), [initial])
	const [text, setText, draft] = useDraft(draftKey, initialText)

	// ---------- Deshacer y rehacer: copias del texto. Lo que comparte `key` (un trazo, un arrastre) es un solo paso
	const [history, setHistory] = useState<{ past: string[]; future: string[] }>({ past: [], future: [] })
	const lastKey = useRef<string>(undefined)
	const write = (next: string, key?: string) => {
		if (next === text) return
		if (!key || key !== lastKey.current) setHistory((h) => ({ past: [...h.past, text].slice(-HISTORY), future: [] }))
		lastKey.current = key
		setText(next)
	}
	const commit = (t: TemplateV2, key?: string) => write(fmt(t), key)
	const undo = () => {
		const prev = history.past.at(-1)
		if (prev === undefined) return
		setHistory({ past: history.past.slice(0, -1), future: [text, ...history.future] })
		lastKey.current = undefined
		setText(prev)
	}
	const redo = () => {
		const [next, ...future] = history.future
		if (next === undefined) return
		setHistory({ past: [...history.past, text], future })
		lastKey.current = undefined
		setText(next)
	}

	const parsed = useMemo(() => {
		let json: unknown
		try {
			json = JSON.parse(text)
		} catch (e) {
			return { errors: [`No es JSON válido: ${(e as Error).message}`] }
		}
		// las mismas comprobaciones que la API: assets de la pantalla y lo que anunció la placa
		const { caps, limits, display } = d.info ?? {}
		const r = validateTemplate(json, {
			assets: Object.fromEntries(d.assets.map((a) => [a.id, a])),
			...(caps && { caps }),
			...(limits && { limits }),
			...(display && { display: { w: Math.min(display.w, display.h), h: Math.max(display.w, display.h) } }),
		})
		return {
			doc: isDoc(json) ? json : undefined,
			template: r.ok ? r.template : undefined,
			errors: r.ok ? [] : api.issueLines(r.issues),
		}
	}, [text, d.assets, d.info])
	// Con errores se sigue viendo lo último que valía
	const [shown, setShown] = useState<TemplateV2>(() => parsed.template ?? d.template)
	if (parsed.template && parsed.template !== shown) setShown(parsed.template)

	// Los bytes que viajan a la placa (sin `ui`), medidos como los mide el servidor
	const size = useMemo(
		() => parsed.doc && new TextEncoder().encode(canonicalJson(stripUi(parsed.doc))).length,
		[parsed.doc],
	)
	const maxSize = d.info?.limits?.tpl

	const [view, setView] = useState<'visual' | 'code'>('visual')
	const [testing, setTesting] = useState(false)
	const [tool, setTool] = useState<Tool>('select')
	const [brush, setBrush] = useState<Brush>({ color: '#ffffff', filled: true, scale: 4, asset: d.assets[0]?.id ?? '' })
	const [zoom, setZoom] = useState(2)
	const [picked, setSelection] = useState<Selection>({ layer: null, element: null })
	const selection = { ...picked, layer: picked.layer ?? parsed.doc?.layers.at(-1)?.id ?? null }
	const fetched = useAssetData(d.deviceId, library ? [] : d.assets)
	const loaded = library?.data ?? fetched.loaded
	const assetError = fetched.error
	// lo que tendría la placa: los datos guardados y sus constantes
	const vars = useMemo(() => ({ ...d.vars, ...d.constants }), [d.vars, d.constants])

	const keep = useMutation({
		mutationFn: () => api.addToLibrary({ template: parsed.template, deviceId: d.deviceId }),
		onSuccess: () => qc.invalidateQueries({ queryKey: ['library'] }),
	})
	const save = useMutation<unknown>({
		mutationFn: () => (library ? library.save(parsed.template!) : api.putTemplateV2(d.deviceId, parsed.template)),
		onSuccess: (detail) => {
			if (library) return draft.reset()
			qc.setQueryData(['display', d.deviceId], detail)
			void qc.invalidateQueries({ queryKey: ['display-template', d.deviceId] })
			draft.reset()
			if (draftKey.split('/').length > 4) navigate(`/displays/${d.deviceId}/plantillas`)
		},
	})
	const upload = useMutation({
		mutationFn: async (file: File) => {
			const name = file.name.replace(/\.[^.]*$/, '').toLowerCase()
			const id =
				name
					.replace(/[^a-z0-9_-]+/g, '-')
					.replace(/^[-_]+/, '')
					.slice(0, 24) || 'imagen'
			await api.uploadAsset(d.deviceId, id, file, {})
			return id
		},
		onSuccess: async (asset) => {
			await qc.invalidateQueries({ queryKey: ['display', d.deviceId] })
			setBrush((b) => ({ ...b, asset }))
			setTool('image')
		},
	})

	const onKey = (e: KeyboardEvent) => {
		// dentro de un campo, Ctrl+Z es el del navegador
		if ((e.target as Element).matches('input, textarea, select') || !(e.ctrlKey || e.metaKey)) return
		const k = e.key.toLowerCase()
		if (k === 'z' && !e.shiftKey) undo()
		else if (k === 'y' || k === 'z') redo()
		else return
		e.preventDefault()
	}

	const panel = parsed.doc && {
		doc: parsed.doc,
		selection,
		select: setSelection,
		commit: (t: TemplateV2) => commit(t),
		assets: d.assets.map((a) => a.id),
	}

	return (
		<div className="space-y-4" onKeyDown={onKey}>
			<div className="flex flex-wrap items-end gap-2">
				<div className="flex gap-1" role="group" aria-label="Vista del editor">
					<button
						type="button"
						className={tab(view === 'visual')}
						aria-pressed={view === 'visual'}
						onClick={() => setView('visual')}
					>
						Visual
					</button>
					<button
						type="button"
						className={tab(view === 'code')}
						aria-pressed={view === 'code'}
						onClick={() => setView('code')}
					>
						Código
					</button>
				</div>
				<button type="button" className="btn btn-ghost" disabled={!history.past.length} onClick={undo}>
					Deshacer
				</button>
				<button type="button" className="btn btn-ghost" disabled={!history.future.length} onClick={redo}>
					Rehacer
				</button>
				<label className="field ml-auto">
					<span className="sr-only">Partir de un ejemplo</span>
					<select
						value=""
						onChange={(e) => {
							const next = e.target.value === 'blank' ? BLANK : (EXAMPLES[e.target.value] as TemplateV2)
							write(fmt(fresh(next, d.templates)))
							setSelection({ layer: null, element: null })
						}}
					>
						<option value="" disabled>
							Nueva plantilla desde…
						</option>
						<option value="blank">En blanco</option>
						{Object.keys(EXAMPLES).map((name) => (
							<option key={name} value={name}>
								Ejemplo: {name}
							</option>
						))}
					</select>
				</label>
			</div>

			{view === 'code' ? (
				<div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
					<label className="field">
						Plantilla (JSON)
						<textarea
							value={text}
							onChange={(e) => write(e.target.value, 'code')}
							rows={28}
							spellCheck={false}
							aria-invalid={!parsed.template}
						/>
					</label>
					<EnginePreview deviceId={d.deviceId} template={shown} vars={vars} assets={d.assets} data={library?.data} />
				</div>
			) : !panel ? (
				<p className="alert alert-warning">El JSON está roto o le faltan las capas: arréglalo en «Código».</p>
			) : (
				<div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)_18rem] lg:items-start">
					<div className="space-y-4 max-lg:order-2">
						<Layers {...panel} />
						<Elements {...panel} />
					</div>
					<div className="min-w-0 space-y-3 max-lg:order-1">
						<div className="flex flex-wrap justify-center gap-1" role="group" aria-label="Modo del lienzo">
							<button type="button" className={tab(!testing)} aria-pressed={!testing} onClick={() => setTesting(false)}>
								Dibujar
							</button>
							<button
								type="button"
								className={tab(testing)}
								aria-pressed={testing}
								disabled={!parsed.template}
								onClick={() => setTesting(true)}
							>
								Probar
							</button>
							<label className="flex items-center gap-2 text-sm">
								Zoom
								<select className="w-20" value={zoom} onChange={(e) => setZoom(Number(e.target.value))}>
									{[1, 2, 3, 4, 6].map((z) => (
										<option key={z} value={z}>
											{z}×
										</option>
									))}
								</select>
							</label>
						</div>
						{testing ? (
							<EnginePreview
								deviceId={d.deviceId}
								template={shown}
								vars={vars}
								assets={d.assets}
								data={library?.data}
								zoom={zoom}
								controls
							/>
						) : (
							<>
								<div className="flex flex-wrap justify-center gap-1" role="group" aria-label="Herramientas">
									{TOOLS.map(([t, label]) => (
										<button
											key={t}
											type="button"
											className={tab(tool === t)}
											aria-pressed={tool === t}
											onClick={() => setTool(t)}
										>
											{label}
										</button>
									))}
								</div>
								<div className="flex flex-wrap items-center justify-center gap-3 text-sm">
									<label className="flex items-center gap-2">
										Color
										<input
											type="color"
											className="h-9 w-11"
											value={brush.color}
											onChange={(e) => setBrush({ ...brush, color: e.target.value })}
										/>
									</label>
									<label className="check">
										<input
											type="checkbox"
											checked={brush.filled}
											onChange={(e) => setBrush({ ...brush, filled: e.target.checked })}
										/>
										Rellenar formas
									</label>
									<label className="flex items-center gap-2">
										Píxel del lápiz
										<select
											className="w-20"
											value={brush.scale}
											onChange={(e) => setBrush({ ...brush, scale: Number(e.target.value) })}
										>
											{[1, 2, 4, 8].map((s) => (
												<option key={s} value={s}>
													{s} px
												</option>
											))}
										</select>
									</label>
								</div>
								{tool === 'image' && (
									<div className="flex flex-wrap items-end justify-center gap-3">
										<label className="field">
											Imagen que colocar
											<select value={brush.asset} onChange={(e) => setBrush({ ...brush, asset: e.target.value })}>
												<option value="" disabled>
													{d.assets.length ? 'Elige…' : 'No hay imágenes'}
												</option>
												{d.assets.map((a) => (
													<option key={a.id}>{a.id}</option>
												))}
											</select>
										</label>
										<label className="field" hidden={!!library}>
											Subir PNG o JPEG
											<input
												type="file"
												accept="image/png,image/jpeg"
												onChange={(e) => {
													const file = e.target.files?.[0]
													if (file) upload.mutate(file)
													e.target.value = ''
												}}
											/>
										</label>
									</div>
								)}
								{!parsed.template && (
									<p className="alert alert-warning">
										La plantilla tiene errores: se ve la última versión válida. Corrígelos o deshaz para seguir
										dibujando.
									</p>
								)}
								{/* inert: ni ratón ni teclado editan sobre una versión que ya no es la del código */}
								<div inert={!parsed.template} className={parsed.template ? '' : 'opacity-60'}>
									<Canvas
										doc={shown}
										assets={loaded}
										tool={tool}
										brush={brush}
										zoom={zoom}
										selection={selection}
										select={setSelection}
										commit={commit}
										onPlaced={() => setTool('select')}
									/>
								</div>
							</>
						)}
					</div>
					<div className="space-y-4 max-lg:order-3">
						<Inspector {...panel} />
						<TemplateProps {...panel} />
					</div>
				</div>
			)}

			{size !== undefined &&
				(maxSize !== undefined && size > maxSize ? (
					<p className="alert alert-warning">
						La plantilla ocupa {size.toLocaleString('es')} B y la placa admite {maxSize.toLocaleString('es')} B:
						redúcela.
					</p>
				) : (
					<p className="text-right text-xs text-fg-muted">
						Tamaño de la plantilla: {size.toLocaleString('es')} B
						{maxSize !== undefined && ` de ${maxSize.toLocaleString('es')} B que admite la placa`}
					</p>
				))}
			<Problems lines={parsed.errors} />
			<Problems
				lines={[...api.errorLines(save.error, EXPLAIN), ...api.errorLines(upload.error), ...api.errorLines(keep.error)]}
			/>
			<Problems lines={assetError ? ['No se pudieron cargar las imágenes de la pantalla.'] : []} />
			<div className="card flex flex-wrap items-center justify-end gap-3 px-4 py-3">
				<p className="mr-auto text-sm text-fg-muted">
					{library ? (
						'Se guarda en tu biblioteca.'
					) : (
						<>
							Se guarda con el id «{parsed.doc?.id ?? '?'}» (si ya existe, lo sustituye) y queda en la pantalla.
							{!d.online && ' Está sin conexión: la recibirá al conectarse.'}
						</>
					)}
				</p>
				<Status m={save} text="Guardada." />
				<Status m={keep} text="Copiada a tu biblioteca." />
				{!library && (
					<button
						type="button"
						className="btn btn-secondary"
						disabled={!parsed.template || keep.isPending}
						onClick={() => keep.mutate()}
					>
						Guardar en mi biblioteca
					</button>
				)}
				{draft.dirty && (
					<button type="button" className="btn btn-ghost" onClick={() => write(initialText)}>
						Descartar cambios
					</button>
				)}
				<button
					type="button"
					className="btn btn-primary"
					disabled={!parsed.template || save.isPending}
					onClick={() => save.mutate()}
				>
					{library ? 'Guardar' : 'Guardar y enviar a la pantalla'}
				</button>
			</div>
		</div>
	)
}
