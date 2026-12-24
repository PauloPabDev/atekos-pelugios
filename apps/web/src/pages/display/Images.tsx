import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { deleteUnusedAssets } from './client'
import { freeId, slug } from './common'
import type { D } from './DisplayLayout'

const CARD_HEAD = 'border-b border-line px-4 py-3 sm:px-5'
const CARD_FOOT = 'flex flex-wrap items-center justify-end gap-3 border-t border-line px-4 py-3 sm:px-5'

type Size = { w?: string | undefined; h?: string | undefined; frames?: string | undefined }
const sizeOf = (form: HTMLFormElement): Size => {
	const get = (k: string) => (form.elements.namedItem(k) as HTMLInputElement).value || undefined
	return { w: get('w'), h: get('h'), frames: get('frames') }
}
const filesOf = (form: HTMLFormElement) => [...((form.elements.namedItem('file') as HTMLInputElement).files ?? [])]

function SizeFields({ a }: { a?: api.AssetMeta }) {
	return (
		<>
			<label className="field">
				Ancho en px (opcional)
				<input name="w" type="number" min={1} max={320} placeholder={a && String(a.w)} />
			</label>
			<label className="field">
				Alto en px (opcional)
				<input name="h" type="number" min={1} max={320} placeholder={a && String(a.h)} />
			</label>
			<label className="field">
				Fotogramas, apilados en vertical (opcional)
				<input name="frames" type="number" min={1} max={64} defaultValue={a && a.n > 1 ? a.n : undefined} />
			</label>
		</>
	)
}

export function Images({ d }: { d: D }) {
	const id = d.deviceId
	const qc = useQueryClient()
	const [confirming, setConfirming] = useState('')
	const [editing, setEditing] = useState('')
	const refresh = () => qc.invalidateQueries({ queryKey: ['display', id] })
	// Una por una; los ids salen del nombre del archivo y no pisan los que hay
	const upload = useMutation({
		mutationFn: async (form: HTMLFormElement) => {
			const files = filesOf(form)
			const wanted = (form.elements.namedItem('id') as HTMLInputElement).value
			const taken = new Set(d.assets.map((a) => a.id))
			const saved: string[] = []
			const failed: string[] = []
			for (const file of files) {
				// con un solo archivo, un id escrito a mano sustituye a propósito
				const assetId = files.length === 1 && wanted ? wanted : freeId(slug(file.name), taken)
				try {
					await api.uploadAsset(id, assetId, file, sizeOf(form))
					taken.add(assetId)
					saved.push(assetId)
				} catch (err) {
					failed.push(`${file.name}: ${api.errorLines(err as Error).join('. ')}`)
				}
			}
			return { saved, failed }
		},
		onSettled: refresh,
	})
	const edit = useMutation({
		mutationFn: async ({ a, form }: { a: api.AssetMeta; form: HTMLFormElement }) => {
			const size = sizeOf(form)
			const newId = (form.elements.namedItem('newId') as HTMLInputElement).value || a.id
			let file: Blob | undefined = filesOf(form)[0]
			// Cambiar solo el tamaño: se parte de lo que ya está guardado
			if (!file && (size.w || size.h || (size.frames && Number(size.frames) !== a.n)))
				file = await (await fetch(api.assetPreviewUrl(id, a))).blob()
			if (newId !== a.id) await api.updateAsset(id, a.id, { id: newId })
			if (file) await api.uploadAsset(id, newId, file, { ...size, frames: size.frames ?? String(a.n) })
		},
		onSuccess: () => setEditing(''),
		onSettled: refresh,
	})
	const toggle = useMutation({
		mutationFn: (a: api.AssetMeta) => api.updateAsset(id, a.id, { enabled: a.enabled === false }),
		onSuccess: refresh,
	})
	const del = useMutation({ mutationFn: (asset: string) => api.deleteAsset(id, asset), onSuccess: refresh })
	// «Limpiar sin usar» (§8.4): las imágenes que ya no usa ninguna plantilla guardada
	const [cleaning, setCleaning] = useState(false)
	const clean = useMutation({
		mutationFn: () => deleteUnusedAssets(id),
		onSuccess: () => {
			setCleaning(false)
			return refresh()
		},
	})
	const active = d.assets.filter((a) => a.enabled !== false)
	const kb = Math.ceil(active.reduce((n, a) => n + a.bytes, 0) / 1024)
	const unused = d.assets.filter((a) => a.usedByActive === false)

	return (
		<section className="card" aria-labelledby="imagenes">
			<div className={CARD_HEAD}>
				<h2 id="imagenes">Imágenes</h2>
				<p className="mt-1 text-sm text-fg-muted">
					Súbelas aquí y la plantilla las usa por su nombre. Llevas {active.length} de 32 imágenes y {kb} de 1024 KB.
					Al cambiar de plantilla, la pantalla borra de su memoria las que la nueva no usa; aquí se quedan hasta que
					las borres.
				</p>
			</div>
			<ul className="divide-y divide-line empty:hidden" aria-label="Imágenes">
				{d.assets.map((a) => (
					<li key={a.id} className="px-4 py-3 sm:px-5">
						<div className="flex flex-wrap items-center gap-3">
							<img
								src={api.assetPreviewUrl(id, a)}
								alt=""
								className={`size-12 rounded bg-zinc-900 object-contain ${a.enabled === false ? 'opacity-40' : ''}`}
							/>
							<div className="min-w-0 flex-1">
								<p className="mono break-all">{a.id}</p>
								<p className="text-xs text-fg-muted">
									{a.w}×{a.h} px{a.n > 1 && `, ${a.n} fotogramas`}, {Math.ceil(a.bytes / 1024)} KB
								</p>
							</div>
							{a.enabled === false && <span className="badge">Desactivada</span>}
							{a.usedByActive !== undefined && (
								<span className={a.usedByActive ? 'badge badge-success' : 'badge'}>
									{a.usedByActive ? 'En uso' : 'Sin usar'}
								</span>
							)}
							<button
								type="button"
								className="btn btn-ghost"
								aria-expanded={editing === a.id}
								onClick={() => {
									edit.reset()
									setEditing(editing === a.id ? '' : a.id)
								}}
							>
								Editar <span className="sr-only">{a.id}</span>
							</button>
							<button
								type="button"
								className="btn btn-ghost"
								disabled={toggle.isPending}
								onClick={() => toggle.mutate(a)}
							>
								{a.enabled === false ? 'Activar' : 'Desactivar'} <span className="sr-only">{a.id}</span>
							</button>
							<button
								type="button"
								className={confirming === a.id ? 'btn btn-danger' : 'btn btn-ghost'}
								disabled={del.isPending}
								onClick={() => {
									if (confirming !== a.id) return setConfirming(a.id)
									setConfirming('')
									del.mutate(a.id)
								}}
							>
								{confirming === a.id ? `Sí, borrar ${a.id}` : `Borrar ${a.id}`}
							</button>
						</div>
						{editing === a.id && (
							<form
								aria-label={`Editar ${a.id}`}
								className="mt-3 grid gap-4 sm:grid-cols-2"
								onSubmit={(e) => {
									e.preventDefault()
									edit.mutate({ a, form: e.currentTarget })
								}}
							>
								<label className="field">
									Nuevo id
									<input name="newId" pattern="[a-z0-9][a-z0-9_\-]{0,23}" defaultValue={a.id} spellCheck={false} />
								</label>
								<label className="field">
									Cambiar el archivo (opcional)
									<input name="file" type="file" accept="image/png,image/jpeg" />
								</label>
								<SizeFields a={a} />
								<div className="sm:col-span-2">
									<Problems lines={api.errorLines(edit.error)} />
									<button className="btn btn-primary" disabled={edit.isPending} aria-busy={edit.isPending}>
										Guardar cambios
									</button>
								</div>
							</form>
						)}
					</li>
				))}
			</ul>
			{(unused.length > 0 || clean.isSuccess) && (
				<div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3 sm:px-5">
					<p className="min-w-0 flex-1 basis-56 text-sm text-fg-muted">
						{cleaning
							? 'Se borran las imágenes que no usa ninguna plantilla guardada. Las que usa otra plantilla de esta pantalla se quedan.'
							: clean.data
								? `Borradas: ${clean.data.deleted.length ? clean.data.deleted.join(', ') : 'ninguna (otra plantilla las usa)'}.`
								: `${unused.length} imágenes no las usa la plantilla activa.`}
					</p>
					{cleaning ? (
						<>
							<button type="button" className="btn btn-danger" disabled={clean.isPending} onClick={() => clean.mutate()}>
								Sí, borrar
							</button>
							<button type="button" className="btn btn-secondary" onClick={() => setCleaning(false)}>
								Cancelar
							</button>
						</>
					) : (
						<button type="button" className="btn btn-secondary" onClick={() => setCleaning(true)}>
							Limpiar sin usar
						</button>
					)}
					<Problems lines={api.errorLines(clean.error)} />
				</div>
			)}
			<form
				aria-label="Subir imagen"
				className="border-t border-line"
				onSubmit={(e) => {
					e.preventDefault()
					const form = e.currentTarget
					upload.mutate(form, { onSuccess: (r) => !r.failed.length && form.reset() })
				}}
			>
				<div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
					<label className="field">
						Archivos PNG o JPEG (puedes elegir varios)
						<input name="file" type="file" required multiple accept="image/png,image/jpeg" />
					</label>
					<label className="field">
						Nombre (opcional, solo al subir una; si ya existe, la sustituye)
						<input name="id" pattern="[a-z0-9][a-z0-9_\-]{0,23}" autoComplete="off" spellCheck={false} />
					</label>
					<SizeFields />
					<div className="sm:col-span-2">
						<Problems
							lines={[...(upload.data?.failed ?? []), ...[toggle, del].flatMap((m) => api.errorLines(m.error))]}
						/>
					</div>
				</div>
				<div className={CARD_FOOT}>
					<p role="status" className="text-sm text-success-fg">
						{upload.data?.saved.length ? `Subidas: ${upload.data.saved.join(', ')}.` : ''}
					</p>
					<button className="btn btn-secondary" disabled={upload.isPending} aria-busy={upload.isPending}>
						Subir
					</button>
				</div>
			</form>
		</section>
	)
}
