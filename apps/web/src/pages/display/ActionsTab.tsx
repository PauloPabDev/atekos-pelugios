import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ActionDelivery, ActionRule, ActionRuleInput } from '@atekos/shared/v2'
import * as api from '../../api'
import { Icon } from '../../components/Icon'
import { Problems } from '../../components/Problems'
import { Status } from '../../components/Status'
import { EmptyState, Loading, Switch } from '../../components/ui'
import { useLiveEvents } from '../../hooks/useLive'
import { fullDate } from '../../labels'
import { alertTitle } from './alerts'
import { getDocs, listActions, listDeliveries, putActions, testAction } from './client'
import type { D } from './DisplayLayout'

const MAX = 10
const SYSTEM_ALERTS = ['low_signal', 'signal_ok', 'low_memory', 'storage_full', 'template_error', 'reconnected']
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
const OTHER = '__otro'
type Pair = [string, string]

// Lo que se edita de una acción (los secretos nunca llegan del servidor: solo `hasSecret`)
type Row = {
	id?: string
	name: string
	on: string
	enabled: boolean
	method: (typeof METHODS)[number]
	url: string
	query: Pair[]
	headers: Pair[]
	bodyType: 'none' | 'json' | 'form'
	json: string
	form: Pair[]
	authType: 'none' | 'bearer' | 'header'
	authName: string
	hasSecret: boolean
	secret: string
	sign: boolean
	apply: boolean
}

const pairs = (r: Record<string, string> | undefined): Pair[] => Object.entries(r ?? {})
const record = (p: Pair[]) => Object.fromEntries(p.filter(([k]) => k.trim()))

const toRow = (a: ActionRule): Row => ({
	id: a.id,
	name: a.name,
	on: a.on,
	enabled: a.enabled,
	method: a.method,
	url: a.url,
	query: pairs(a.query),
	headers: pairs(a.headers),
	bodyType: a.body?.type ?? 'none',
	json:
		a.body?.type === 'json'
			? typeof a.body.content === 'string'
				? a.body.content
				: JSON.stringify(a.body.content, null, 2)
			: '',
	form: a.body?.type === 'form' ? pairs(a.body.content) : [],
	authType: a.auth.type,
	authName: a.auth.type === 'header' ? a.auth.name : '',
	hasSecret: a.auth.type !== 'none' && a.auth.hasSecret,
	secret: '',
	sign: !!a.sign,
	apply: !!a.applyResponseVars,
})

const blank = (on: string): Row => ({
	name: '',
	on,
	enabled: true,
	method: 'POST',
	url: 'https://',
	query: [],
	headers: [],
	bodyType: 'none',
	json: '',
	form: [],
	authType: 'none',
	authName: '',
	hasSecret: false,
	secret: '',
	sign: false,
	apply: false,
})

function toInput(r: Row): ActionRuleInput {
	const query = record(r.query)
	const headers = record(r.headers)
	return {
		...(r.id && { id: r.id }),
		name: r.name.trim(),
		on: r.on.trim(),
		enabled: r.enabled,
		method: r.method,
		url: r.url.trim(),
		...(Object.keys(query).length && { query }),
		...(Object.keys(headers).length && { headers }),
		...(r.bodyType === 'json' && { body: { type: 'json' as const, content: r.json } }),
		...(r.bodyType === 'form' && { body: { type: 'form' as const, content: record(r.form) } }),
		auth:
			r.authType === 'none'
				? { type: 'none' }
				: r.authType === 'bearer'
					? { type: 'bearer', ...(r.secret && { secret: r.secret }) }
					: { type: 'header', name: r.authName.trim(), ...(r.secret && { secret: r.secret }) },
		sign: r.sign,
		applyResponseVars: r.apply,
	}
}

// «Cuándo»: de dónde viene lo que dispara la acción
function whenLabel(on: string, sends: string[]) {
	if (on === 'alert:*') return 'Cualquier aviso'
	if (on.startsWith('alert:')) return `Aviso: ${alertTitle(on.slice(6))}`
	return sends.includes(on) ? `La pantalla manda «${on}»` : `Evento «${on}»`
}

// empieza por ['display', id]: el flujo en vivo la recarga cuando cambia la plantilla
const useDocs = (d: D) =>
	useQuery({
		queryKey: ['display', d.deviceId, 'docs', d.activeTemplateId, d.rev],
		queryFn: () => getDocs(d.deviceId),
		staleTime: 15_000,
	})

export function ActionsTab({ d }: { d: D }) {
	const qc = useQueryClient()
	const id = d.deviceId
	const key = ['display', id, 'actions']
	const actions = useQuery({ queryKey: key, queryFn: () => listActions(id) })
	const docs = useDocs(d)
	const sends = docs.data?.sends ?? []
	// Sin tocar nada, lo guardado
	const [edited, setEdited] = useState<Row[]>()
	const [open, setOpen] = useState<number>()
	const saved = actions.data
	const rows = edited ?? saved?.map(toRow) ?? []
	const [signSecrets, setSignSecrets] = useState<{ name: string; secret: string }[]>([])

	const set = (i: number, change: Partial<Row>) => setEdited(rows.map((r, j) => (j === i ? { ...r, ...change } : r)))
	const save = useMutation({
		mutationFn: () => putActions(id, rows.map(toInput)),
		onSuccess: (list) => {
			qc.setQueryData(
				key,
				list.map((a) => {
					const kept = { ...a }
					delete kept.signSecret // la clave de firma se enseña una vez, no se guarda en la caché
					return kept
				}),
			)
			setSignSecrets(list.flatMap((a) => (a.signSecret ? [{ name: a.name, secret: a.signSecret }] : [])))
			setEdited(undefined)
			setOpen(undefined)
		},
	})

	return (
		<div className="space-y-6">
			<section className="card" aria-labelledby="acciones">
				<div className="border-b border-line px-4 py-3 sm:px-5">
					<h2 id="acciones">Acciones</h2>
					<p className="mt-1 text-sm text-fg-muted">
						Qué hacer cuando la pantalla manda un evento o da un aviso: por ejemplo, avisar a otra aplicación o a tu
						servidor en una dirección de internet. Hasta {MAX}.
					</p>
				</div>
				{actions.isPending && (
					<div className="px-4 sm:px-5">
						<Loading />
					</div>
				)}
				{actions.error && (
					<div className="p-4 sm:p-5">
						<Problems lines={['No se pudieron cargar las acciones.', ...api.errorLines(actions.error)]} />
					</div>
				)}
				{saved && rows.length === 0 && (
					<div className="p-4 sm:p-5">
						<EmptyState icon="bolt" title="Aún no hay acciones">
							Crea una para que algo pase cuando la pantalla mande un evento o avise de un problema.
						</EmptyState>
					</div>
				)}
				<ul className="divide-y divide-line empty:hidden" aria-label="Acciones">
					{rows.map((r, i) => (
						<ActionItem
							key={r.id ?? `nueva-${i}`}
							d={d}
							row={r}
							saved={saved?.find((a) => a.id === r.id)}
							sends={sends.map((s) => s.event)}
							sendFields={sends.find((s) => s.event === r.on)?.fields ?? []}
							isOpen={open === i}
							onToggle={() => setOpen(open === i ? undefined : i)}
							onChange={(c) => set(i, c)}
							onRemove={() => {
								setEdited(rows.filter((_, j) => j !== i))
								setOpen(undefined)
							}}
						/>
					))}
				</ul>
				{signSecrets.length > 0 && (
					<div role="status" className="alert alert-info m-4 space-y-1 sm:m-5">
						<p>Copia ahora la clave de firma para comprobar que los envíos vienen de aquí: no se vuelve a mostrar.</p>
						{signSecrets.map((s) => (
							<p key={s.name} className="break-all">
								{s.name}: <code className="mono">{s.secret}</code>
							</p>
						))}
					</div>
				)}
				<div className="px-4 sm:px-5">
					<Problems lines={api.errorLines(save.error)} />
				</div>
				<div className="flex flex-wrap items-center justify-end gap-3 border-t border-line px-4 py-3 sm:px-5">
					<Status m={save} text="Acciones guardadas." />
					{edited && (
						<button
							type="button"
							className="btn btn-ghost"
							onClick={() => {
								setEdited(undefined)
								setOpen(undefined)
							}}
						>
							Descartar cambios
						</button>
					)}
					<button
						type="button"
						className="btn btn-secondary"
						disabled={!saved || rows.length >= MAX}
						onClick={() => {
							setEdited([...rows, blank(sends[0]?.event ?? 'alert:*')])
							setOpen(rows.length)
						}}
					>
						<Icon name="plus" size={16} />
						Añadir acción
					</button>
					<button
						type="button"
						className="btn btn-primary"
						disabled={!edited || save.isPending}
						onClick={() => save.mutate()}
					>
						Guardar acciones
					</button>
				</div>
			</section>
			<Deliveries d={d} names={Object.fromEntries((saved ?? []).map((a) => [a.id, a.name]))} />
		</div>
	)
}

function ActionItem({
	d,
	row: r,
	saved,
	sends,
	sendFields,
	isOpen,
	onToggle,
	onChange,
	onRemove,
}: {
	d: D
	row: Row
	saved: ActionRule | undefined
	sends: string[]
	sendFields: string[]
	isOpen: boolean
	onToggle: () => void
	onChange: (c: Partial<Row>) => void
	onRemove: () => void
}) {
	const known =
		r.on === 'alert:*' || sends.includes(r.on) || (r.on.startsWith('alert:') && SYSTEM_ALERTS.includes(r.on.slice(6)))
	// «Otro»: lo elegido a mano, o algo que no está en la lista (las opciones de la plantilla llegan después)
	const [pickedOther, setCustom] = useState(false)
	const custom = pickedOther || (!known && r.on !== '')
	const [changingSecret, setChangingSecret] = useState(false)
	const dirty = !saved || JSON.stringify(toInput(r)) !== JSON.stringify(toInput({ ...toRow(saved), secret: '' }))
	const test = useMutation({
		// los datos de muestra rellenan los {{data.x}} con lo que manda ese evento
		mutationFn: () =>
			testAction(
				d.deviceId,
				r.id!,
				sendFields.length ? Object.fromEntries(sendFields.map((f) => [f, 'prueba'])) : undefined,
			),
	})
	const host = (() => {
		try {
			return new URL(r.url.replace(/\{\{[^}]*\}\}/g, 'x')).host
		} catch {
			return r.url
		}
	})()

	return (
		<li className="space-y-3 px-4 py-3 sm:px-5">
			<div className="flex flex-wrap items-center gap-3">
				<div className="min-w-0 flex-1 basis-48">
					<p className="text-sm font-medium break-words text-fg">{r.name || 'Acción sin nombre'}</p>
					<p className="text-xs break-words text-fg-muted">
						{whenLabel(r.on, sends)} → {r.method} {host}
					</p>
				</div>
				<Switch
					checked={r.enabled}
					label={`Acción activa: ${r.name || 'sin nombre'}`}
					onChange={() => onChange({ enabled: !r.enabled })}
				/>
				<button type="button" className="btn btn-secondary" aria-expanded={isOpen} onClick={onToggle}>
					{isOpen ? 'Cerrar' : 'Editar'} <span className="sr-only">{r.name}</span>
				</button>
				<button
					type="button"
					className="btn btn-secondary"
					disabled={!r.id || dirty || test.isPending}
					title={!r.id || dirty ? 'Guarda los cambios antes de probar' : undefined}
					onClick={() => test.mutate()}
				>
					Probar <span className="sr-only">{r.name}</span>
				</button>
			</div>
			{test.data && <TestResult r={test.data} />}
			<Problems lines={api.errorLines(test.error)} />

			{isOpen && (
				<div className="space-y-4 rounded-lg border border-line bg-canvas p-4">
					<label className="field">
						Nombre
						<input value={r.name} maxLength={60} required onChange={(e) => onChange({ name: e.target.value })} />
					</label>

					<div className="grid gap-4 sm:grid-cols-2">
						<label className="field">
							Cuándo
							<select
								value={custom ? OTHER : r.on}
								onChange={(e) => {
									if (e.target.value === OTHER) {
										setCustom(true)
										onChange({ on: '' })
									} else {
										setCustom(false)
										onChange({ on: e.target.value })
									}
								}}
							>
								{sends.length > 0 && (
									<optgroup label="Lo que manda la plantilla">
										{sends.map((s) => (
											<option key={s} value={s}>
												La pantalla manda «{s}»
											</option>
										))}
									</optgroup>
								)}
								<optgroup label="Avisos de la pantalla">
									<option value="alert:*">Cualquier aviso</option>
									{SYSTEM_ALERTS.map((c) => (
										<option key={c} value={`alert:${c}`}>
											{alertTitle(c)}
										</option>
									))}
								</optgroup>
								<option value={OTHER}>Otro (escribirlo)…</option>
							</select>
						</label>
						<label className="field">
							Método
							<select value={r.method} onChange={(e) => onChange({ method: e.target.value as Row['method'] })}>
								{METHODS.map((m) => (
									<option key={m}>{m}</option>
								))}
							</select>
						</label>
					</div>
					{custom && (
						<label className="field">
							Evento o aviso (nombre exacto)
							<input
								value={r.on}
								spellCheck={false}
								placeholder="mi_evento o alert:mi_aviso"
								onChange={(e) => onChange({ on: e.target.value })}
							/>
							<small>
								Un evento que manda tu plantilla, o «alert:» y el código de un aviso. «alert:*» son todos los avisos.
							</small>
						</label>
					)}

					<label className="field">
						Dirección (URL)
						<input
							type="text"
							inputMode="url"
							spellCheck={false}
							value={r.url}
							placeholder="https://ejemplo.com/aviso"
							onChange={(e) => onChange({ url: e.target.value })}
						/>
						<small>
							Debe empezar por https. Puedes meter datos del evento: {'{{data.nombre}}'}, y también {'{{name}}'} (el
							evento), {'{{display}}'} (esta pantalla) y {'{{ts}}'} (la hora).
						</small>
					</label>

					<Pairs label="Parámetros de la dirección" value={r.query} onChange={(query) => onChange({ query })} />
					<Pairs label="Cabeceras" value={r.headers} onChange={(headers) => onChange({ headers })} />

					<fieldset className="space-y-2">
						<legend className="text-sm font-medium text-fg">Contenido que se envía</legend>
						<select
							aria-label="Tipo de contenido"
							value={r.bodyType}
							onChange={(e) => onChange({ bodyType: e.target.value as Row['bodyType'] })}
						>
							<option value="none">El de siempre (el evento y sus datos en JSON)</option>
							<option value="json">JSON a mi manera</option>
							<option value="form">Formulario (nombre = valor)</option>
						</select>
						{r.bodyType === 'json' && (
							<label className="field">
								Cuerpo (JSON)
								<textarea
									rows={5}
									spellCheck={false}
									value={r.json}
									placeholder={'{"temperatura": "{{data.temp}}"}'}
									onChange={(e) => onChange({ json: e.target.value })}
								/>
								<small>Usa {'{{data.x}}'} para meter un dato que manda la pantalla.</small>
							</label>
						)}
						{r.bodyType === 'form' && (
							<Pairs label="Campos del formulario" value={r.form} onChange={(form) => onChange({ form })} />
						)}
					</fieldset>

					<fieldset className="space-y-3">
						<legend className="text-sm font-medium text-fg">Acceso al destino</legend>
						<select
							aria-label="Tipo de acceso"
							value={r.authType}
							onChange={(e) => onChange({ authType: e.target.value as Row['authType'], secret: '' })}
						>
							<option value="none">Sin clave</option>
							<option value="bearer">Clave (Bearer)</option>
							<option value="header">Clave en una cabecera</option>
						</select>
						{r.authType === 'header' && (
							<label className="field">
								Nombre de la cabecera
								<input
									value={r.authName}
									spellCheck={false}
									placeholder="X-Api-Key"
									onChange={(e) => onChange({ authName: e.target.value })}
								/>
							</label>
						)}
						{r.authType !== 'none' &&
							(r.hasSecret && !changingSecret ? (
								<p className="flex flex-wrap items-center gap-3 text-sm">
									<span className="font-medium text-success-fg">Guardado ✓</span>
									<span className="text-fg-muted">La clave no se vuelve a mostrar.</span>
									<button type="button" className="link" onClick={() => setChangingSecret(true)}>
										cambiar
									</button>
								</p>
							) : (
								<label className="field">
									Clave secreta
									<input
										type="password"
										autoComplete="new-password"
										value={r.secret}
										onChange={(e) => onChange({ secret: e.target.value })}
									/>
									<small>Se guarda cifrada y solo se usa para hablar con ese destino.</small>
								</label>
							))}
					</fieldset>

					<label className="check">
						<input type="checkbox" checked={r.sign} onChange={(e) => onChange({ sign: e.target.checked })} />
						Firmar el envío, para que el destino compruebe que viene de aquí
					</label>
					<label className="check">
						<input type="checkbox" checked={r.apply} onChange={(e) => onChange({ apply: e.target.checked })} />
						Usar la respuesta como datos de la pantalla (si responde {'{"vars": {…}}'})
					</label>

					<div className="flex justify-end">
						<button type="button" className="btn btn-danger-outline" onClick={onRemove}>
							<Icon name="trash" size={16} />
							Quitar esta acción
						</button>
					</div>
				</div>
			)}
		</li>
	)
}

function TestResult({ r }: { r: ActionDelivery }) {
	return (
		<p role="status" className={`alert ${r.ok ? 'alert-info' : 'alert-error'}`}>
			{r.ok
				? `La prueba funcionó (${r.ms} ms).`
				: `La prueba no funcionó: ${r.error ?? 'sin respuesta'}${r.status ? ` (código ${r.status})` : ''}.`}
		</p>
	)
}

function Pairs({ label, value, onChange }: { label: string; value: Pair[]; onChange: (v: Pair[]) => void }) {
	const set = (i: number, k: 0 | 1, v: string) =>
		onChange(value.map((p, j) => (j === i ? (k === 0 ? [v, p[1]] : [p[0], v]) : p)))
	return (
		<fieldset className="space-y-2">
			<legend className="text-sm font-medium text-fg">{label}</legend>
			{value.map(([k, v], i) => (
				<div key={i} className="flex items-center gap-2">
					<input
						aria-label={`${label}: nombre ${i + 1}`}
						className="min-w-0 flex-1"
						value={k}
						spellCheck={false}
						placeholder="nombre"
						onChange={(e) => set(i, 0, e.target.value)}
					/>
					<input
						aria-label={`${label}: valor ${i + 1}`}
						className="min-w-0 flex-1"
						value={v}
						spellCheck={false}
						placeholder="valor o {{data.x}}"
						onChange={(e) => set(i, 1, e.target.value)}
					/>
					<button
						type="button"
						className="btn btn-icon btn-ghost"
						aria-label={`Quitar ${label.toLowerCase()} ${i + 1}`}
						onClick={() => onChange(value.filter((_, j) => j !== i))}
					>
						<Icon name="x" size={18} />
					</button>
				</div>
			))}
			<button type="button" className="btn btn-ghost" onClick={() => onChange([...value, ['', '']])}>
				<Icon name="plus" size={16} />
				Añadir {label.toLowerCase()}
			</button>
		</fieldset>
	)
}

// Las últimas entregas; cada una que llega por el flujo en vivo recarga la lista
function Deliveries({ d, names }: { d: D; names: Record<string, string> }) {
	const qc = useQueryClient()
	const key = ['display', d.deviceId, 'deliveries']
	const list = useQuery({ queryKey: key, queryFn: () => listDeliveries(d.deviceId) })
	useLiveEvents(d.deviceId, 'delivery', () => void qc.invalidateQueries({ queryKey: key }))

	return (
		<section className="card" aria-labelledby="entregas">
			<div className="border-b border-line px-4 py-3 sm:px-5">
				<h2 id="entregas">Últimos envíos</h2>
				<p className="mt-1 text-sm text-fg-muted">Lo que han hecho las acciones: las últimas 20 veces.</p>
			</div>
			{list.isPending && (
				<div className="px-4 sm:px-5">
					<Loading />
				</div>
			)}
			{list.error && (
				<div className="p-4 sm:p-5">
					<Problems lines={['No se pudo cargar el registro.', ...api.errorLines(list.error)]} />
				</div>
			)}
			{list.data?.length === 0 && (
				<p className="px-4 py-6 text-center text-sm text-fg-muted sm:px-5">Todavía no se ha enviado nada.</p>
			)}
			<ol className="divide-y divide-line empty:hidden" aria-label="Últimos envíos">
				{list.data?.map((e) => (
					<li key={`${e.at}-${e.actionId}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 sm:px-5">
						<span className={e.ok ? 'badge badge-success' : 'badge badge-danger'}>{e.ok ? 'Enviado' : 'Falló'}</span>
						<span className="min-w-0 flex-1 basis-40 text-sm break-words text-fg">
							{names[e.actionId] ?? 'Acción borrada'}
							<span className="text-fg-muted">
								{' '}
								· {e.event}
								{e.test ? ' (prueba)' : ''}
							</span>
							{!e.ok && e.error && (
								<span className="block text-danger-fg">
									{e.error}
									{e.status ? ` (código ${e.status})` : ''}
								</span>
							)}
						</span>
						<time className="text-xs text-fg-muted" dateTime={e.at}>
							{fullDate(e.at)} · {e.ms} ms
						</time>
					</li>
				))}
			</ol>
		</section>
	)
}
