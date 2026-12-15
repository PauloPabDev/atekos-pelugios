import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { pruneValues } from '@atekos/shared/v2'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { Status } from '../../components/Status'
import { Loading } from '../../components/ui'
import { EXPLAIN, freeId, slug } from './common'
import { getTemplateDocs, putTemplateDocs } from './client'
import type { D } from './DisplayLayout'
import { Images } from './Images'
import { Markdown } from './Markdown'

const MAX_DOCS = 16 * 1024

export function TemplateTab({ d }: { d: D }) {
	// Lo que se quitó la última vez que se cambió de plantilla (se queda a la vista hasta que se cierre)
	const [notice, setNotice] = useState<{ to: string; pruned: string[] }>()
	return (
		<div className="space-y-6">
			<Active d={d} />
			{notice && (
				<div role="status" className="alert alert-info flex flex-wrap items-start gap-3">
					<p className="min-w-0 flex-1">
						Ahora la pantalla usa «{notice.to}».{' '}
						{notice.pruned.length > 0 ? (
							<>
								Se quitaron los datos que la nueva plantilla no usa: <strong>{notice.pruned.join(', ')}</strong>.
							</>
						) : (
							'No se quitó ningún dato.'
						)}
					</p>
					<button type="button" className="btn btn-ghost" onClick={() => setNotice(undefined)}>
						Entendido
					</button>
				</div>
			)}
			<Templates d={d} onSwitched={setNotice} />
			<Images d={d} />
			<Advanced d={d} />
		</div>
	)
}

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
				<p className="mt-1 text-sm text-fg-muted">
					{d.docs?.short ?? ui?.desc ?? 'Esta plantilla no tiene descripción.'}
				</p>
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
					Explica para qué sirve la plantilla y qué datos y botones tiene. Esto no ocupa memoria en la pantalla: lo lee
					tu IA vía MCP para saber cómo manejarla.
				</p>
				{docs.isPending && <Loading />}
				{docs.error && <Problems lines={['No se pudieron cargar las instrucciones.', ...api.errorLines(docs.error)]} />}
				{docs.data && !editing && (saved ? <Markdown text={saved} /> : <p className="text-sm text-fg-muted">Aún no hay instrucciones.</p>)}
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

// Las plantillas de la pantalla y el cambio de una a otra
function Templates({ d, onSwitched }: { d: D; onSwitched: (n: { to: string; pruned: string[] }) => void }) {
	const qc = useQueryClient()
	// El cambio pide confirmación porque los datos vuelven a sus valores iniciales: se le dice cuáles se quitarían
	const [target, setTarget] = useState<{ id: string; pruned: string[]; reset: boolean }>()
	const [deleting, setDeleting] = useState('')
	const done = () => qc.invalidateQueries({ queryKey: ['display', d.deviceId] })

	const ask = useMutation({
		mutationFn: async (id: string) => {
			const t = await api.getSavedTemplate(d.deviceId, id)
			return { id, pruned: pruneValues(d.vars, t).pruned, reset: id !== d.activeTemplateId }
		},
		onSuccess: setTarget,
	})
	const use = useMutation({
		mutationFn: (t: NonNullable<typeof target>) => api.patchDisplay(d.deviceId, { activeTemplateId: t.id }),
		onSuccess: (_r, t) => {
			setTarget(undefined)
			if (t.reset) onSwitched({ to: t.id, pruned: t.pruned })
			return done()
		},
	})
	const del = useMutation({
		mutationFn: (id: string) => api.deleteDisplayTemplate(d.deviceId, id),
		onSuccess: () => {
			setDeleting('')
			return done()
		},
	})

	return (
		<section className="card" aria-labelledby="lista">
			<div className="border-b border-line px-4 py-3 sm:px-5">
				<h2 id="lista">Plantillas de esta pantalla</h2>
				<p className="mt-1 text-sm text-fg-muted">
					La pantalla muestra una cada vez. Al cambiar, se conservan los datos que la nueva plantilla también usa y se quitan los demás.
				</p>
			</div>
			<ul className="divide-y divide-line" aria-label="Plantillas guardadas">
				{d.templates.map((t) => {
					const active = t.id === d.activeTemplateId
					return (
						<li key={t.id} className="space-y-3 px-4 py-3 sm:px-5">
							<div className="flex flex-wrap items-center gap-2">
								<div className="min-w-0 flex-1 basis-40">
									<p className="text-sm font-medium break-all text-fg">{t.id}</p>
									<p className="text-xs text-fg-muted">Versión {t.version}</p>
								</div>
								{active && <span className="badge badge-brand">Activa</span>}
								{t.enabled === false && <span className="badge">Desactivada</span>}
								{!active && (
									<>
										<button
											type="button"
											className="btn btn-secondary"
											disabled={ask.isPending || use.isPending || t.enabled === false}
											aria-label={`Usar ${t.id}`}
											onClick={() => ask.mutate(t.id)}
										>
											Usar esta
										</button>
										<button
											type="button"
											className={deleting === t.id ? 'btn btn-danger' : 'btn btn-ghost'}
											disabled={del.isPending}
											aria-label={deleting === t.id ? `Sí, borrar ${t.id}` : `Borrar ${t.id}`}
											onClick={() => (deleting === t.id ? del.mutate(t.id) : setDeleting(t.id))}
										>
											{deleting === t.id ? 'Sí, borrar' : 'Borrar'}
										</button>
									</>
								)}
							</div>
							{target?.id === t.id && (
								<div role="alert" className="alert alert-warning space-y-3">
									<p>
										Vas a cambiar a «{t.id}».{' '}
										{target.pruned.length > 0 ? (
											<>
												Se quitarán estos datos, que la nueva plantilla no usa: <strong>{target.pruned.join(', ')}</strong>.
											</>
										) : (
											'No se quitará ningún dato.'
										)}
									</p>
									<div className="flex flex-wrap gap-2">
										<button type="button" className="btn btn-primary" disabled={use.isPending} onClick={() => use.mutate(target)}>
											Cambiar a {t.id}
										</button>
										<button type="button" className="btn btn-secondary" onClick={() => setTarget(undefined)}>
											Cancelar
										</button>
									</div>
								</div>
							)}
						</li>
					)
				})}
			</ul>
			<div className="px-4 pb-3 sm:px-5">
				<Problems lines={[ask, use, del].flatMap((m) => api.errorLines(m.error, EXPLAIN))} />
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
					Para quien diseña plantillas a mano: el editor con capas y el código (JSON). Nada cambia en la pantalla hasta
					que guardes.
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
						</li>
					))}
				</ul>
				<Problems lines={[...api.errorLines(toggle.error, EXPLAIN), ...(load.data?.failed ?? [])]} />
				<p role="status" className="text-sm text-success-fg">
					{load.data?.saved.length ? `Guardadas: ${load.data.saved.join(', ')}.` : ''}
				</p>
			</div>
		</details>
	)
}
