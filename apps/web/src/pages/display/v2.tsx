import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as api from '../../api'
import { EMPTY_DRAFT, KeyValueEditor, kvChanges, type KvDraft } from '../../components/KeyValueEditor'
import { Problems } from '../../components/Problems'
import { Status } from '../../components/Status'
import { EmptyState, Loading } from '../../components/ui'
import { useDraft } from '../../hooks/useDraft'
import { fullDate, groupByDay } from '../../labels'
import { EXPLAIN, freeId, slug } from './common'

// Las pestañas de una pantalla MetaDisplay 2
type Props = { d: api.DisplayDetailV2 }

const CARD_HEAD = 'border-b border-line px-4 py-3 sm:px-5'
const CARD_FOOT = 'flex flex-wrap items-center justify-end gap-3 border-t border-line px-4 py-3 sm:px-5'

export function SendEvent({ d }: Props) {
	const [invalid, setInvalid] = useState('')
	const qc = useQueryClient()
	const send = useMutation({
		// sin nombre de evento, son solo variables (se guardan y llegan al conectarse)
		mutationFn: (e: { name: string; v?: unknown }) =>
			e.name ? api.sendEvent(d.deviceId, e) : api.patchVars(d.deviceId, e.v as Record<string, unknown>),
		onSuccess: () => qc.invalidateQueries({ queryKey: ['display', d.deviceId] }),
	})
	const onSubmit = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault()
		const form = new FormData(e.currentTarget)
		const name = String(form.get('name'))
		const text = String(form.get('v')).trim()
		setInvalid('')
		if (!name && !text) return setInvalid('Escribe un evento, unas variables o las dos cosas.')
		if (name && !d.online) return setInvalid('La pantalla no está conectada: el evento no llegaría.')
		try {
			send.mutate(text ? { name, v: JSON.parse(text) } : { name })
		} catch (err) {
			send.reset() // que no quede el «enviado» (o el error) del intento anterior
			setInvalid(`No es JSON válido: ${(err as Error).message}`)
		}
	}

	return (
		<form className="card" aria-labelledby="evento" onSubmit={onSubmit}>
			<h2 id="evento" className={CARD_HEAD}>
				Mensaje propio
			</h2>
			<div className="space-y-4 p-4 sm:p-5">
				{!d.online && (
					<p className="alert alert-info">Sin conexión: un evento no llegaría; las variables sí, al conectarse.</p>
				)}
				<label className="field">
					Nombre del evento (opcional)
					<input name="name" pattern="[a-z0-9][a-z0-9_\-]{0,31}" autoComplete="off" spellCheck={false} />
				</label>
				<label className="field">
					Variables (JSON, opcional)
					<textarea name="v" rows={2} spellCheck={false} placeholder='{"ventas": 12}' />
				</label>
				<Problems lines={[...(invalid ? [invalid] : []), ...api.errorLines(send.error, EXPLAIN)]} />
			</div>
			<div className={CARD_FOOT}>
				<Status m={send} text="Mensaje enviado." />
				<button className="btn btn-primary" disabled={send.isPending}>
					Enviar mensaje
				</button>
			</div>
		</form>
	)
}

export function DataV2({ d }: Props) {
	return (
		<div className="space-y-6">
			<Vars d={d} />
			<Images d={d} />
		</div>
	)
}

function Vars({ d }: Props) {
	const qc = useQueryClient()
	const [draft, setDraft, { dirty, reset }] = useDraft<KvDraft>(`/displays/${d.deviceId}/datos`, EMPTY_DRAFT)
	// Los valores iniciales de la plantilla y, encima, los enviados
	const data = { ...d.template.vars, ...d.vars }
	const { patch, remove, errors, count } = kvChanges(data, draft)
	const invalid = Object.keys(errors).length > 0
	const save = useMutation({
		// null borra: la variable vuelve a su valor inicial
		mutationFn: () => api.patchVars(d.deviceId, { ...patch, ...Object.fromEntries(remove.map((k) => [k, null])) }),
		onSuccess: async () => {
			await qc.invalidateQueries({ queryKey: ['display', d.deviceId] })
			reset()
		},
	})

	return (
		<form
			className="card"
			aria-labelledby="vars-title"
			onSubmit={(e) => {
				e.preventDefault()
				if (!invalid) save.mutate()
			}}
		>
			<div className={CARD_HEAD}>
				<h2 id="vars-title">Variables</h2>
				<p className="mt-1 text-sm text-fg-muted">
					Al quitar una, vuelve al valor inicial de la plantilla. Si la pantalla está desconectada, las recibe al
					conectarse.
				</p>
			</div>
			<KeyValueEditor value={data} draft={draft} onChange={setDraft} strict />
			{save.error && (
				<div className="border-t border-line p-4 sm:px-5">
					<Problems lines={api.errorLines(save.error, { invalid_vars: 'La API rechazó las variables:' })} />
				</div>
			)}
			<div className={CARD_FOOT}>
				<Status m={save} text="Variables enviadas." />
				{dirty && (
					<button type="button" className="btn btn-ghost" onClick={reset}>
						Descartar
					</button>
				)}
				<button className="btn btn-primary" disabled={!count || invalid || save.isPending}>
					Enviar a la pantalla
				</button>
			</div>
		</form>
	)
}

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

function Images({ d }: Props) {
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
	const used = d.assets.filter((a) => a.enabled !== false)
	const kb = Math.ceil(used.reduce((n, a) => n + a.bytes, 0) / 1024)

	return (
		<section className="card" aria-labelledby="imagenes">
			<div className={CARD_HEAD}>
				<h2 id="imagenes">Imágenes</h2>
				<p className="mt-1 text-sm text-fg-muted">
					Úsalas en la plantilla con un elemento «image» y su id. Activas: {used.length} de 32, {kb} de 1024 KB. Las
					desactivadas no van a la placa ni ocupan su espacio.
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
						Id (opcional, solo al subir una; si ya existe, la sustituye)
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
					<button className="btn btn-primary" disabled={upload.isPending} aria-busy={upload.isPending}>
						Subir
					</button>
				</div>
			</form>
		</section>
	)
}

export function ActivityV2({ d }: Props) {
	const events = useQuery({
		queryKey: ['display-events', d.deviceId],
		queryFn: () => api.listDeviceEventsV2(d.deviceId),
		refetchInterval: 3000,
	})

	return (
		<section>
			<h2>Actividad</h2>
			<p className="mt-1 text-sm text-fg-muted">Los eventos que ha enviado la pantalla.</p>
			<div className="mt-4 space-y-5">
				{events.isPending && <Loading />}
				{events.error && <Problems lines={['No se pudo cargar la actividad.', ...api.errorLines(events.error)]} />}
				{events.data?.length === 0 && (
					<EmptyState icon="screen" title="Sin actividad todavía">
						Aparece cuando la plantilla envía un evento (acción «send»).
					</EmptyState>
				)}
				{groupByDay(events.data ?? [], (ev) => ev.ts).map((g) => (
					<div key={g.day}>
						<h3 className="mb-2 text-sm font-medium text-fg-muted">{g.label}</h3>
						<ol className="card divide-y divide-line">
							{g.items.map((ev) => (
								<li key={`${ev.boot}-${ev.id}`} className="px-4 py-3 sm:px-5">
									<p className="text-sm font-medium break-words text-fg">{ev.name}</p>
									<p className="mt-0.5 text-xs break-words text-fg-subtle">
										<time dateTime={ev.ts}>{fullDate(ev.ts)}</time>
										{Object.keys(ev.data).length > 0 && ` · ${JSON.stringify(ev.data)}`}
									</p>
								</li>
							))}
						</ol>
					</div>
				))}
			</div>
		</section>
	)
}
