import { useMemo, useState } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'
import { pruneValues, type ServerVars, type TemplateV2 } from '@atekos/shared/v2'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { Status } from '../../components/Status'
import { useToast } from '../../components/Toasts'
import { HOLA } from '../../dicho/hola'
import { Placa } from '../../dicho/Placa'
import { useLiveDisplay } from '../../hooks/useLive'
import { Picker, type Choice } from '../screen/Picker'
import { EnginePreview, useAssetData } from './EnginePreview'
import { Loading } from '../../components/ui'
import { EXPLAIN, freeId, slug } from './common'
import { getTemplateDocs, putTemplateDocs } from './client'
import type { D } from './DisplayLayout'
import { Images } from './Images'
import { Markdown } from './Markdown'

const MAX_DOCS = 16 * 1024

export function TemplateTab({ d }: { d: D }) {
	const qc = useQueryClient()
	const navigate = useNavigate()
	const toast = useToast()
	const live = useLiveDisplay(d.deviceId)
	const online = live?.online ?? d.online
	const { loaded } = useAssetData(d.deviceId, d.assets)
	const vars = useMemo(() => ({ ...d.vars, ...d.constants }) as ServerVars, [d.vars, d.constants])
	const activeId = d.activeTemplateId
	const others = d.templates.filter((t) => t.id !== activeId && t.enabled !== false)
	const saved = useQueries({
		queries: others.map((t) => ({
			queryKey: ['display', d.deviceId, 'saved', t.id, t.version],
			queryFn: () => api.getSavedTemplate(d.deviceId, t.id),
			retry: false,
		})),
	})
	const library = useQuery({ queryKey: ['library'], queryFn: api.listLibrary, retry: false })
	const members = useQuery({ queryKey: ['members', d.deviceId], queryFn: () => api.getMembers(d.deviceId) })

	const info = (t: TemplateV2 | undefined, id: string) => ({ name: t?.ui?.title ?? id, desc: t?.ui?.desc })
	const activate = (id: string) => () => api.patchDisplay(d.deviceId, { activeTemplateId: id })
	const onScreen: Choice[] = [
		{ key: activeId, ...info(d.template, activeId), template: d.template, current: true, put: activate(activeId) },
		...others.map((t, i) => {
			const template = saved[i]?.data
			return {
				key: t.id,
				...info(template, t.id),
				template,
				pruned: template ? pruneValues(d.vars, template).pruned : [],
				put: activate(t.id),
			}
		}),
	]
	const have = new Set(d.templates.map((t) => t.id))
	const mine: Choice[] = (library.data ?? [])
		.filter((i) => !have.has(i.template.id))
		.map((i) => ({
			key: `biblioteca:${i.id}`,
			name: i.title,
			desc: i.template.ui?.desc,
			template: i.template,
			pruned: pruneValues(d.vars, i.template).pruned,
			put: () => api.applyLibraryItem(i.id, d.deviceId),
		}))
	const test: Choice[] = have.has(HOLA.id)
		? []
		: [
				{
					key: HOLA.id,
					...info(HOLA, HOLA.id),
					template: HOLA,
					pruned: pruneValues(d.vars, HOLA).pruned,
					put: () => api.putTemplateV2(d.deviceId, HOLA, true),
				},
			]

	return (
		<div className="space-y-6">
			<Picker
				placa={(tried) => (
					<Placa online={online} note={tried ? 'Todavía no está puesta' : undefined}>
						<EnginePreview
							deviceId={d.deviceId}
							template={tried?.template ?? d.template}
							vars={tried?.template ? NO_VARS : vars}
							assets={d.assets}
							zoom={2}
							label={tried ? `Probando ${tried.name}` : 'Vista previa de la pantalla'}
						/>
					</Placa>
				)}
				groups={[
					{ title: 'Las que ya están aquí', items: onScreen },
					{ title: 'Mis plantillas', items: mine },
					{ title: 'De prueba', items: test },
				]}
				current={{ template: d.template, vars }}
				assets={loaded}
				replaces={{
					name: d.template.ui?.title ?? activeId,
					who: members.data?.activity.find((a) => a.action === 'cambió la plantilla')?.who,
				}}
				onPut={async (c) => {
					await qc.invalidateQueries({ queryKey: ['display', d.deviceId] })
					toast({ kind: 'success', text: `Ya está puesta: ${c.name}` })
					void navigate(`/displays/${d.deviceId}`)
				}}
			>
				<Link to="/conectar" className="link inline-flex min-h-11 items-center">
					Pedirle una nueva a ChatGPT u otra IA
				</Link>
				<Active d={d} />
				<Images d={d} />
				<Advanced d={d} />
			</Picker>
		</div>
	)
}

const NO_VARS = {}

// La plantilla activa: qué hace (corta) y cómo se usa (larga, para personas y para la IA)
function Active({ d }: { d: D }) {
	const qc = useQueryClient()
	const id = d.activeTemplateId
	const key = ['display', d.deviceId, 'template-docs', id]
	const docs = useQuery({ queryKey: key, queryFn: () => getTemplateDocs(d.deviceId, id) })
	const [draft, setDraft] = useState<string>()
	const saved = docs.data?.instructions ?? ''
	const editing = draft !== undefined
	const save = useMutation({
		mutationFn: (text: string) => putTemplateDocs(d.deviceId, id, text),
		onSuccess: (r) => {
			qc.setQueryData(key, r)
			void qc.invalidateQueries({ queryKey: ['display', d.deviceId, 'docs'] })
			setDraft(undefined)
		},
	})
	const ui = d.template.ui
	const bytes = new TextEncoder().encode(draft ?? '').length

	return (
		<section className="card" aria-labelledby="activa">
			<div className="border-b border-line px-4 py-3 sm:px-5">
				<h2 id="activa">{ui?.title ?? id}</h2>
				<p className="mt-1 text-sm text-fg-muted">{d.docs?.short ?? ui?.desc ?? 'Esta plantilla no tiene descripción.'}</p>
			</div>
			<div className="space-y-3 p-4 sm:p-5">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h3 className="text-sm font-medium text-fg">Instrucciones</h3>
					{!editing && docs.data && (
						<button type="button" className="btn btn-secondary" onClick={() => setDraft(saved)}>
							{saved ? 'Editar instrucciones' : 'Escribir instrucciones'}
						</button>
					)}
				</div>
				<p className="text-xs text-fg-muted">
					Explica para qué sirve la plantilla y qué datos y botones tiene. Esto no ocupa memoria en la pantalla: lo lee tu
					IA vía MCP para saber cómo manejarla.
				</p>
				{docs.isPending && <Loading />}
				{docs.error && <Problems lines={['No se pudieron cargar las instrucciones.', ...api.errorLines(docs.error)]} />}
				{docs.data &&
					!editing &&
					(saved ? <Markdown text={saved} /> : <p className="text-sm text-fg-muted">Aún no hay instrucciones.</p>)}
				{editing && (
					<form
						className="space-y-3"
						onSubmit={(e) => {
							e.preventDefault()
							if (bytes <= MAX_DOCS) save.mutate(draft)
						}}
					>
						<label className="field">
							Instrucciones (Markdown)
							<textarea
								rows={10}
								value={draft}
								spellCheck
								onChange={(e) => setDraft(e.target.value)}
								aria-describedby="docs-count"
							/>
						</label>
						<p id="docs-count" className={bytes > MAX_DOCS ? 'text-sm text-danger-fg' : 'text-xs text-fg-muted'}>
							{(bytes / 1024).toFixed(1)} de 16 KB
						</p>
						{draft.trim() && (
							<div className="rounded-md border border-line bg-canvas p-3">
								<p className="mb-2 text-xs font-medium text-fg-muted">Así se verá</p>
								<Markdown text={draft} />
							</div>
						)}
						<Problems lines={api.errorLines(save.error, EXPLAIN)} />
						<div className="flex flex-wrap justify-end gap-2">
							<button type="button" className="btn btn-ghost" onClick={() => setDraft(undefined)}>
								Cancelar
							</button>
							<button className="btn btn-primary" disabled={save.isPending || bytes > MAX_DOCS}>
								Guardar instrucciones
							</button>
						</div>
					</form>
				)}
				<Status m={save} text="Instrucciones guardadas." />
			</div>
		</section>
	)
}

// Lo de siempre para quien programa plantillas: el editor visual y el de código, y subir plantillas en JSON
function Advanced({ d }: { d: D }) {
	const qc = useQueryClient()
	const base = `/displays/${d.deviceId}/plantillas`
	const done = () => qc.invalidateQueries({ queryKey: ['display', d.deviceId] })
	const toggle = useMutation({
		mutationFn: (t: { id: string; enabled: boolean }) => api.setTemplateEnabled(d.deviceId, t.id, t.enabled),
		onSuccess: done,
	})
	// Borrar pide un segundo toque sobre el mismo botón
	const [deleting, setDeleting] = useState('')
	const del = useMutation({
		mutationFn: (id: string) => api.deleteDisplayTemplate(d.deviceId, id),
		onSuccess: () => {
			setDeleting('')
			return done()
		},
	})
	// Una por una y sin activarlas. Un id que ya existe no se pisa: se guarda con sufijo.
	const load = useMutation({
		mutationFn: async (files: File[]) => {
			const taken = new Set(d.templates.map((t) => t.id))
			const saved: string[] = []
			const failed: string[] = []
			for (const file of files)
				try {
					const template = JSON.parse(await file.text()) as { id?: unknown }
					const id = freeId(typeof template.id === 'string' ? template.id : slug(file.name), taken, 40)
					await api.putTemplateV2(d.deviceId, { ...template, id }, false)
					taken.add(id)
					saved.push(id)
				} catch (err) {
					failed.push(`${file.name}: ${api.errorLines(err as Error, EXPLAIN).join('. ') || (err as Error).message}`)
				}
			return { saved, failed }
		},
		onSettled: done,
	})

	return (
		<details className="card">
			<summary className="cursor-pointer px-4 py-3 text-sm font-medium text-fg sm:px-5">Modo avanzado</summary>
			<div className="space-y-4 border-t border-line p-4 sm:p-5">
				<p className="text-sm text-fg-muted">
					Para quien diseña plantillas a mano: el editor con capas y el código (JSON). Nada cambia en la pantalla hasta que
					guardes.
				</p>
				<div className="flex flex-wrap gap-2">
					<Link to={base} className="btn btn-secondary">
						Abrir el editor de la plantilla activa
					</Link>
					<Link to={`${base}/nueva`} className="btn btn-secondary">
						Nueva plantilla
					</Link>
				</div>
				<label className="field">
					Subir plantillas (.json)
					<input
						type="file"
						multiple
						accept=".json,application/json"
						disabled={load.isPending}
						onChange={(e) => {
							load.mutate([...(e.target.files ?? [])])
							e.target.value = ''
						}}
					/>
				</label>
				<ul className="divide-y divide-line">
					{d.templates.map((t) => (
						<li key={t.id} className="flex flex-wrap items-center gap-2 py-2">
							<span className="min-w-0 flex-1 basis-32 text-sm break-all">{t.id}</span>
							<Link to={`${base}/${t.id}`} className="btn btn-ghost" aria-label={`Editar ${t.id}`}>
								Editar
							</Link>
							{t.id !== d.activeTemplateId && (
								<button
									type="button"
									className="btn btn-ghost"
									disabled={toggle.isPending}
									aria-label={`${t.enabled === false ? 'Habilitar' : 'Deshabilitar'} ${t.id}`}
									onClick={() => toggle.mutate({ id: t.id, enabled: t.enabled === false })}
								>
									{t.enabled === false ? 'Habilitar' : 'Deshabilitar'}
								</button>
							)}
							{t.id !== d.activeTemplateId && (
								<button
									type="button"
									className={deleting === t.id ? 'btn btn-danger' : 'btn btn-ghost'}
									disabled={del.isPending}
									aria-label={deleting === t.id ? `Sí, borrar ${t.id}` : `Borrar ${t.id}`}
									onClick={() => (deleting === t.id ? del.mutate(t.id) : setDeleting(t.id))}
								>
									{deleting === t.id ? 'Sí, borrar' : 'Borrar'}
								</button>
							)}
						</li>
					))}
				</ul>
				<Problems
					lines={[
						...api.errorLines(toggle.error, EXPLAIN),
						...api.errorLines(del.error, EXPLAIN),
						...(load.data?.failed ?? []),
					]}
				/>
				<p role="status" className="text-sm text-success-fg">
					{load.data?.saved.length ? `Guardadas: ${load.data.saved.join(', ')}.` : ''}
				</p>
			</div>
		</details>
	)
}
