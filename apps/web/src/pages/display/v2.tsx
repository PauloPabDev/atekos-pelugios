import { useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { validateTemplate } from '@atekos/shared/v2'
import * as api from '../../api'
import { EMPTY_DRAFT, KeyValueEditor, kvChanges, type KvDraft } from '../../components/KeyValueEditor'
import { Problems } from '../../components/Problems'
import { Status } from '../../components/Status'
import { EmptyState, Loading } from '../../components/ui'
import bici from '../../examples-v2/bici.json'
import mensaje from '../../examples-v2/mensaje.json'
import ventas from '../../examples-v2/ventas.json'
import { useDraft } from '../../hooks/useDraft'
import { fullDate, groupByDay } from '../../labels'
import { NextSchedules } from '../schedules/NextSchedules'
import { EXPLAIN, fmt } from './common'
import { EnginePreview } from './EnginePreview'

// Las pestañas de una pantalla MetaDisplay 2
type Props = { d: api.DisplayDetailV2 }

const CARD_HEAD = 'border-b border-line px-4 py-3 sm:px-5'
const CARD_FOOT = 'flex flex-wrap items-center justify-end gap-3 border-t border-line px-4 py-3 sm:px-5'
const EXAMPLES: Record<string, unknown> = { ventas, mensaje, bici }

const Preview = ({ d, template = d.template }: Props & { template?: api.DisplayDetailV2['template'] }) => (
	<EnginePreview deviceId={d.deviceId} template={template} vars={d.vars} assets={d.assets} />
)

export function LiveV2({ d }: Props) {
	return (
		<div className="grid gap-6 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-start lg:gap-8">
			<section aria-labelledby="vista">
				<h2 id="vista" className="mb-3 text-center lg:text-left">
					Vista previa en vivo
				</h2>
				<Preview d={d} />
			</section>
			<div className="space-y-6">
				<Problems lines={d.info?.problems?.map((p) => `La pantalla avisa: ${p.message}`) ?? []} />
				<SendEvent d={d} />
				<NextSchedules target={{ kind: 'display', id: d.deviceId }} />
			</div>
		</div>
	)
}

function SendEvent({ d }: Props) {
	const [invalid, setInvalid] = useState('')
	const send = useMutation({
		mutationFn: (e: { name: string; v?: unknown }) => api.sendEvent(d.deviceId, e),
	})
	const onSubmit = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault()
		const form = new FormData(e.currentTarget)
		const name = String(form.get('name'))
		const text = String(form.get('v')).trim()
		setInvalid('')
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
				Enviar un evento
			</h2>
			<div className="space-y-4 p-4 sm:p-5">
				{!d.online && <p className="alert alert-info">La pantalla no está conectada: el evento no llegaría.</p>}
				<label className="field">
					Nombre del evento
					<input name="name" required pattern="[a-z0-9][a-z0-9_\-]{0,31}" autoComplete="off" spellCheck={false} />
				</label>
				<label className="field">
					Variables (JSON, opcional)
					<textarea name="v" rows={2} spellCheck={false} placeholder='{"ventas": 12}' />
				</label>
				<Problems lines={[...(invalid ? [invalid] : []), ...api.errorLines(send.error, EXPLAIN)]} />
			</div>
			<div className={CARD_FOOT}>
				<Status m={send} text="Evento enviado." />
				<button className="btn btn-primary" disabled={!d.online || send.isPending}>
					Enviar evento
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

function Images({ d }: Props) {
	const id = d.deviceId
	const qc = useQueryClient()
	const [confirming, setConfirming] = useState('')
	const refresh = () => qc.invalidateQueries({ queryKey: ['display', id] })
	const upload = useMutation({
		mutationFn: (form: HTMLFormElement) => {
			const input = (k: string) => form.elements.namedItem(k) as HTMLInputElement
			const get = (k: string) => input(k).value || undefined
			return api.uploadAsset(id, input('id').value, input('file').files![0]!, {
				w: get('w'),
				h: get('h'),
				frames: get('frames'),
			})
		},
		onSuccess: refresh,
	})
	const del = useMutation({ mutationFn: (asset: string) => api.deleteAsset(id, asset), onSuccess: refresh })

	return (
		<section className="card" aria-labelledby="imagenes">
			<div className={CARD_HEAD}>
				<h2 id="imagenes">Imágenes</h2>
				<p className="mt-1 text-sm text-fg-muted">
					Úsalas en la plantilla con un elemento «image» y su id. Subir con un id existente la sustituye.
				</p>
			</div>
			<ul className="divide-y divide-line empty:hidden" aria-label="Imágenes">
				{d.assets.map((a) => (
					<li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
						<img src={api.assetPreviewUrl(id, a)} alt="" className="size-12 rounded bg-zinc-900 object-contain" />
						<div className="min-w-0 flex-1">
							<p className="mono break-all">{a.id}</p>
							<p className="text-xs text-fg-muted">
								{a.w}×{a.h} px{a.n > 1 && `, ${a.n} fotogramas`}, {Math.ceil(a.bytes / 1024)} KB
							</p>
						</div>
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
					</li>
				))}
			</ul>
			<form
				aria-label="Subir imagen"
				className="border-t border-line"
				onSubmit={(e) => {
					e.preventDefault()
					const form = e.currentTarget
					upload.mutate(form, { onSuccess: () => form.reset() })
				}}
			>
				<div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
					<label className="field">
						Id de la imagen
						<input name="id" required pattern="[a-z0-9][a-z0-9_\-]{0,23}" autoComplete="off" spellCheck={false} />
					</label>
					<label className="field">
						Archivo PNG o JPEG
						<input name="file" type="file" required accept="image/png,image/jpeg" />
					</label>
					<label className="field">
						Ancho en px (opcional)
						<input name="w" type="number" min={1} max={320} />
					</label>
					<label className="field">
						Alto en px (opcional)
						<input name="h" type="number" min={1} max={320} />
					</label>
					<label className="field">
						Fotogramas, apilados en vertical (opcional)
						<input name="frames" type="number" min={1} max={64} />
					</label>
					<div className="sm:col-span-2">
						<Problems lines={[...api.errorLines(upload.error), ...api.errorLines(del.error)]} />
					</div>
				</div>
				<div className={CARD_FOOT}>
					<Status m={upload} text="Imagen subida." />
					<button className="btn btn-primary" disabled={upload.isPending} aria-busy={upload.isPending}>
						Subir imagen
					</button>
				</div>
			</form>
		</section>
	)
}

// La plantilla activa como JSON, validada al escribir con las mismas reglas que la API
export function TemplateV2({ d }: Props) {
	const qc = useQueryClient()
	const initial = useMemo(() => fmt(d.template), [d.template])
	const [text, setText, draft] = useDraft(`/displays/${d.deviceId}/plantillas`, initial)
	const parsed = useMemo(() => {
		let json: unknown
		try {
			json = JSON.parse(text)
		} catch (e) {
			return { errors: [`No es JSON válido: ${(e as Error).message}`] }
		}
		const r = validateTemplate(json, { assets: Object.fromEntries(d.assets.map((a) => [a.id, a])) })
		return r.ok ? { template: r.template, errors: [] } : { errors: api.issueLines(r.issues) }
	}, [text, d.assets])
	const save = useMutation({
		mutationFn: () => api.putTemplateV2(d.deviceId, parsed.template),
		onSuccess: (detail) => {
			qc.setQueryData(['display', d.deviceId], detail)
			draft.reset()
		},
	})

	return (
		<div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start lg:gap-8">
			<form
				className="card"
				aria-label="Editor de plantilla"
				onSubmit={(e) => {
					e.preventDefault()
					if (parsed.template) save.mutate()
				}}
			>
				<div className="space-y-4 p-4 sm:p-5">
					<label className="field">
						Partir de un ejemplo
						<select value="" onChange={(e) => setText(fmt(EXAMPLES[e.target.value]))}>
							<option value="" disabled>
								Elige un ejemplo…
							</option>
							{Object.keys(EXAMPLES).map((name) => (
								<option key={name} value={name}>
									{name}
								</option>
							))}
						</select>
					</label>
					<label className="field">
						Plantilla (JSON)
						<textarea
							value={text}
							onChange={(e) => setText(e.target.value)}
							rows={24}
							spellCheck={false}
							aria-invalid={!parsed.template}
						/>
					</label>
					<Problems lines={parsed.errors} />
					<Problems lines={api.errorLines(save.error, EXPLAIN)} />
				</div>
				<div className={CARD_FOOT}>
					<Status m={save} text="Guardada." />
					{draft.dirty && (
						<button type="button" className="btn btn-ghost" onClick={draft.reset}>
							Descartar
						</button>
					)}
					<button className="btn btn-primary" disabled={!parsed.template || save.isPending}>
						Guardar y activar
					</button>
				</div>
			</form>
			{/* Con errores se sigue viendo la guardada */}
			<div>
				<Preview d={d} template={parsed.template} />
			</div>
		</div>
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
