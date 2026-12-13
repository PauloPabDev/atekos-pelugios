import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import type { DisplayCommand } from '@atekos/shared'
import type { VarsValue } from '@atekos/shared/v2'
import * as api from '../../../api'
import { EMPTY_DRAFT, KeyValueEditor, kvChanges, type KvDraft } from '../../../components/KeyValueEditor'
import { Problems } from '../../../components/Problems'
import { Status } from '../../../components/Status'
import { Loading } from '../../../components/ui'
import { EXPLAIN } from '../common'
import { ActivityV2, SendEvent } from '../v2'
import { capabilities, currentValue, fieldText, formFields, parseInput, type Field } from './control'

type Props = { d: api.DisplayDetailV2 }

// «Vaciar»: la placa olvida su plantilla hasta que se le reenvíe; el servidor no borra nada
const DANGEROUS = [
	['reboot', 'Reiniciar placa'],
	['clear', 'Vaciar pantalla'],
] as const

const CARD_HEAD = 'border-b border-line px-4 py-3 sm:px-5'
const CARD_FOOT = 'flex flex-wrap items-center justify-end gap-3 border-t border-line px-4 py-3 sm:px-5'

export function ControlV2({ d }: Props) {
	return (
		<div className="grid gap-6 lg:grid-cols-2 lg:items-start">
			<div className="space-y-6">
				<TemplateForm key={d.activeTemplateId} d={d} />
				<Actions d={d} />
				<SendEvent d={d} />
			</div>
			<div className="space-y-6">
				<Screen key={d.activeTemplateId} d={d} />
				<Constants d={d} />
				<Traffic d={d} />
			</div>
			<div className="lg:col-span-2">
				<ActivityV2 d={d} />
			</div>
		</div>
	)
}

const useRefresh = (id: string) => {
	const qc = useQueryClient()
	return () => qc.invalidateQueries({ queryKey: ['display', id] })
}

function TemplateForm({ d }: Props) {
	const [edited, setEdited] = useState<Record<string, string>>({})
	const [errors, setErrors] = useState<string[]>([])
	const refresh = useRefresh(d.deviceId)
	const fields = formFields(d.template)
	const save = useMutation({
		mutationFn: (vars: Record<string, VarsValue>) => api.patchVars(d.deviceId, vars),
		onSuccess: async () => {
			await refresh()
			setEdited({})
		},
	})
	const submit = () => {
		const vars: Record<string, VarsValue> = {}
		const bad: string[] = []
		for (const f of fields) {
			const raw = edited[f.name]
			if (raw === undefined) continue
			const r = parseInput(f, raw)
			if ('error' in r) bad.push(r.error)
			else vars[f.name] = r.value
		}
		setErrors(bad)
		if (!bad.length) save.mutate(vars)
	}

	return (
		<form
			className="card"
			aria-label="Datos de la plantilla"
			noValidate
			onSubmit={(e) => {
				e.preventDefault()
				submit()
			}}
		>
			<div className={CARD_HEAD}>
				<h2>{d.template.ui?.title ?? `Plantilla «${d.template.id}»`}</h2>
				<p className="mt-1 text-sm text-fg-muted">
					Los datos que usa. Si la pantalla está desconectada, los recibe al conectarse.
				</p>
			</div>
			<div className="space-y-4 p-4 sm:p-5">
				{!fields.length && <p className="text-sm text-fg-muted">Esta plantilla no tiene variables.</p>}
				{fields.map((f) => (
					<FieldInput
						key={f.name}
						field={f}
						value={edited[f.name] ?? fieldText(currentValue(d.template, d.vars, f.name))}
						onChange={(v) => setEdited({ ...edited, [f.name]: v })}
					/>
				))}
				<Problems lines={[...errors, ...api.errorLines(save.error, { invalid_vars: 'La API rechazó los datos:' })]} />
			</div>
			{fields.length > 0 && (
				<div className={CARD_FOOT}>
					<Status m={save} text="Datos enviados." />
					<button
						type="button"
						className="btn btn-ghost mr-auto"
						disabled={save.isPending}
						onClick={() => save.mutate(Object.fromEntries(fields.map((f) => [f.name, null])))}
					>
						Volver a los iniciales
					</button>
					<button className="btn btn-primary" disabled={!Object.keys(edited).length || save.isPending}>
						Enviar datos
					</button>
				</div>
			)}
		</form>
	)
}

function FieldInput({ field: f, value, onChange }: { field: Field; value: string; onChange: (v: string) => void }) {
	if (f.type === 'bool')
		return (
			<label className="check">
				<input type="checkbox" checked={value === 'true'} onChange={(e) => onChange(String(e.target.checked))} />
				{f.label}
			</label>
		)
	return (
		<label className="field">
			{f.label}
			{f.type === 'options' ? (
				<select value={value} onChange={(e) => onChange(e.target.value)}>
					{f.options!.map((o) => (
						<option key={String(o)}>{String(o)}</option>
					))}
				</select>
			) : f.type === 'color' ? (
				<input
					type="color"
					className="h-11 w-20"
					value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'}
					onChange={(e) => onChange(e.target.value)}
				/>
			) : (
				<input
					type={f.type === 'number' ? 'number' : 'text'}
					min={f.min}
					max={f.max}
					step={f.step ?? 'any'}
					value={value}
					autoComplete="off"
					onChange={(e) => onChange(e.target.value)}
				/>
			)}
			{f.type === 'numbers' && <small>Números separados por comas.</small>}
		</label>
	)
}

function Actions({ d }: Props) {
	const refresh = useRefresh(d.deviceId)
	const presets = d.template.ui?.presets ?? []
	const caps = capabilities(d.template)
	const events = caps.events.filter((name) => !presets.some((p) => p.event === name))
	const run = useMutation({
		mutationFn: async (a: { name?: string | undefined; vars?: object | undefined }) => {
			if (a.name) await api.sendEvent(d.deviceId, { name: a.name, ...(a.vars && { v: a.vars }) })
			else await api.patchVars(d.deviceId, { ...a.vars })
		},
		onSuccess: refresh,
	})
	if (!presets.length && !events.length && !caps.buttons.length) return null

	return (
		<section className="card" aria-labelledby="acciones">
			<h2 id="acciones" className={CARD_HEAD}>
				Acciones
			</h2>
			<div className="space-y-4 p-4 sm:p-5">
				<div className="flex flex-wrap gap-2">
					{presets.map((p) => (
						<button
							key={p.name}
							type="button"
							className="btn btn-secondary"
							disabled={run.isPending || (!!p.event && !d.online)}
							onClick={() => run.mutate({ name: p.event, vars: p.vars })}
						>
							{p.name}
						</button>
					))}
					{events.map((name) => (
						<button
							key={name}
							type="button"
							className="btn btn-secondary"
							disabled={run.isPending || !d.online}
							onClick={() => run.mutate({ name })}
						>
							Evento {name}
						</button>
					))}
					<Status m={run} text="Enviado." />
				</div>
				{!d.online && <p className="alert alert-info">Sin conexión: los eventos no llegarían.</p>}
				{caps.buttons.length > 0 && (
					<div>
						<p className="text-sm font-medium">Botones físicos de la placa</p>
						<ul className="mt-1 text-sm text-fg-muted">
							{caps.buttons.map((b) => (
								<li key={b.on}>
									<code>{b.on}</code>
									{b.label && `: ${b.label}`}
								</li>
							))}
						</ul>
					</div>
				)}
				<Problems lines={api.errorLines(run.error, EXPLAIN)} />
			</div>
		</section>
	)
}

function Screen({ d }: Props) {
	const refresh = useRefresh(d.deviceId)
	const [brightness, setBrightness] = useState(25)
	const [fps, setFps] = useState(String(d.template.screen?.fps ?? 20))
	const state = useQuery({ queryKey: ['display-state', d.deviceId], queryFn: () => api.getDisplayState(d.deviceId) })
	const command = useMutation({
		mutationFn: (c: DisplayCommand) => api.sendDisplayCommand(d.deviceId, c),
	})
	const cmd = useMutation({ mutationFn: (c: api.CmdV2) => api.sendCmd(d.deviceId, c) })
	const [confirming, setConfirming] = useState('')
	// Los fps son de la plantilla: se guarda con el nuevo valor
	const saveFps = useMutation({
		mutationFn: (n: number) =>
			api.putTemplateV2(d.deviceId, { ...d.template, screen: { ...d.template.screen, fps: n } }),
		onSuccess: refresh,
	})
	const n = Number(fps)
	const offline = !d.online
	const reported = state.data?.state

	return (
		<section className="card" aria-labelledby="ajustes-pantalla">
			<h2 id="ajustes-pantalla" className={CARD_HEAD}>
				Pantalla
			</h2>
			<div className="space-y-4 p-4 sm:p-5">
				{offline && <p className="alert alert-info">La pantalla no está conectada: brillo y giro no le llegarían.</p>}
				<label className="field">
					<span>
						Brillo: {brightness} %
						{reported && <small className="ml-2">(la pantalla informa {reported.brightness} %)</small>}
					</span>
					<input
						type="range"
						min={0}
						max={50}
						value={brightness}
						disabled={offline}
						onChange={(e) => setBrightness(Number(e.target.value))}
					/>
				</label>
				<button
					type="button"
					className="btn btn-secondary"
					disabled={offline || command.isPending}
					onClick={() => command.mutate({ type: 'display.brightness', percent: brightness })}
				>
					Aplicar brillo
				</button>
				<label className="field">
					Orientación
					<select
						value=""
						disabled={offline || cmd.isPending}
						onChange={(e) => cmd.mutate({ op: 'rotate', rot: Number(e.target.value) })}
					>
						<option value="" disabled>
							{reported ? `Ahora a ${reported.rot}°: girar a…` : 'Girar a…'}
						</option>
						{[0, 90, 180, 270].map((r) => (
							<option key={r} value={r}>
								{r}°
							</option>
						))}
					</select>
					<small>Giro inmediato; para que quede fijo, cámbialo en la plantilla (Editor).</small>
				</label>
				<form
					className="flex flex-wrap items-end gap-2"
					onSubmit={(e) => {
						e.preventDefault()
						saveFps.mutate(n)
					}}
				>
					<label className="field">
						Fotogramas por segundo (1 a 30)
						<input type="number" min={1} max={30} value={fps} onChange={(e) => setFps(e.target.value)} />
					</label>
					<button className="btn btn-secondary" disabled={!Number.isInteger(n) || n < 1 || n > 30 || saveFps.isPending}>
						Guardar fps
					</button>
				</form>
				<div className="flex flex-wrap gap-2">
					<button
						type="button"
						className="btn btn-ghost"
						disabled={offline || command.isPending}
						onClick={() => command.mutate({ type: 'display.refresh' })}
					>
						Refrescar pantalla
					</button>
					<button
						type="button"
						className="btn btn-ghost"
						disabled={offline || command.isPending}
						onClick={() => command.mutate({ type: 'display.info' })}
					>
						Pedir ficha a la placa
					</button>
					<button
						type="button"
						className="btn btn-ghost"
						disabled={offline || cmd.isPending}
						onClick={() => cmd.mutate({ op: 'tz', offset: -new Date().getTimezoneOffset() * 60 })}
					>
						Usar mi zona horaria
					</button>
					{DANGEROUS.map(([op, label]) => (
						<button
							key={op}
							type="button"
							className={confirming === op ? 'btn btn-danger' : 'btn btn-ghost'}
							disabled={offline || cmd.isPending}
							onClick={() => {
								if (confirming !== op) return setConfirming(op)
								setConfirming('')
								cmd.mutate({ op })
							}}
						>
							{confirming === op ? `Sí, ${label.toLowerCase()}` : label}
						</button>
					))}
					<Link to={`/displays/${d.deviceId}/ajustes`} className="btn btn-ghost">
						Nombre y webhooks
					</Link>
				</div>
				{confirming === 'clear' && (
					<p role="alert" className="text-sm text-danger-fg">
						La placa también olvidará sus variables guardadas, récords incluidos. No se puede deshacer.
					</p>
				)}
				<div>
					<Status m={command} text="Comando enviado." />
					<Status m={cmd} text="Orden enviada." />
					<Status m={saveFps} text="Guardado." />
				</div>
				<Problems lines={[command, cmd, saveFps].flatMap((m) => api.errorLines(m.error, EXPLAIN))} />
			</div>
		</section>
	)
}

function Constants({ d }: Props) {
	const qc = useQueryClient()
	const key = ['display-constants', d.deviceId]
	const query = useQuery({ queryKey: key, queryFn: () => api.getConstants(d.deviceId) })
	const [draft, setDraft] = useState<KvDraft>(EMPTY_DRAFT)
	const data = query.data?.constants ?? {}
	const { patch, remove, errors, count } = kvChanges(data, draft)
	const save = useMutation({
		mutationFn: () =>
			api.putConstants(
				d.deviceId,
				Object.fromEntries(Object.entries({ ...data, ...patch }).filter(([k]) => !remove.includes(k))),
			),
		onSuccess: (r) => {
			qc.setQueryData(key, r)
			setDraft(EMPTY_DRAFT)
		},
	})

	return (
		<form
			className="card"
			aria-label="Constantes de esta placa"
			onSubmit={(e) => {
				e.preventDefault()
				save.mutate()
			}}
		>
			<div className={CARD_HEAD}>
				<h2>Constantes de esta placa</h2>
				<p className="mt-1 text-sm text-fg-muted">
					Valores fijos de esta pantalla (nombre del sitio, número de mesa…) que la plantilla lee como variables.
				</p>
			</div>
			{query.isPending && (
				<div className="px-4">
					<Loading />
				</div>
			)}
			{query.data && <KeyValueEditor value={data} draft={draft} onChange={setDraft} strict />}
			<div className="px-4 sm:px-5">
				<Problems lines={[...api.errorLines(query.error), ...api.errorLines(save.error)]} />
			</div>
			<div className={CARD_FOOT}>
				<Status m={save} text="Constantes guardadas." />
				<button className="btn btn-primary" disabled={!count || Object.keys(errors).length > 0 || save.isPending}>
					Guardar constantes
				</button>
			</div>
		</form>
	)
}

function Traffic({ d }: Props) {
	const caps = capabilities(d.template)
	const row = (label: string, names: string[]) => (
		<div>
			<dt className="text-sm text-fg-muted">{label}</dt>
			<dd className="mt-1 flex flex-wrap gap-1">
				{names.length ? (
					names.map((n) => (
						<span key={n} className="mono">
							{n}
						</span>
					))
				) : (
					<small>Nada</small>
				)}
			</dd>
		</div>
	)
	return (
		<section className="card" aria-labelledby="trafico">
			<h2 id="trafico" className={CARD_HEAD}>
				Qué recibe y qué manda
			</h2>
			<dl className="space-y-3 p-4 sm:p-5">
				{row('Recibe variables', caps.vars)}
				{row('Recibe listas', caps.lists)}
				{row('Recibe eventos', caps.events)}
				{row('Manda eventos', caps.sends)}
			</dl>
		</section>
	)
}
