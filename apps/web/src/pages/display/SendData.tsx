import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { DocList, DocVar } from '@atekos/shared/v2'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { Status } from '../../components/Status'
import { EmptyState, Loading, Switch } from '../../components/ui'
import { EXPLAIN } from './common'
import { useCopy, varsExample } from './copy'
import { getDocs, type Docs } from './client'
import type { D } from './DisplayLayout'
import { fieldText, parseInput, type Field } from './studio/control'

type Value = string | number | boolean | number[] | null
const text = (v: unknown) => (typeof v === 'boolean' ? v : fieldText(v as never))

// Lo que acepta la plantilla (de /docs) en la forma que entiende parseInput
function toField(v: DocVar | DocList): Field {
	if ('size' in v) return { name: v.name, label: v.label ?? v.name, type: 'numbers' }
	return {
		name: v.name,
		label: v.label ?? v.name,
		type: v.options?.length ? 'options' : v.type === 'any' ? 'text' : v.type,
		min: v.min,
		max: v.max,
		step: v.step,
		options: v.options,
	}
}

export const useDocs = (d: D) =>
	useQuery({
		// empieza por ['display', id]: el flujo en vivo la recarga cuando cambia la plantilla
		queryKey: ['display', d.deviceId, 'docs', d.activeTemplateId, d.rev],
		queryFn: () => getDocs(d.deviceId),
		staleTime: 15_000,
	})

export function SendData({ d }: { d: D }) {
	const docs = useDocs(d)
	return (
		<section className="card" aria-labelledby="mandar">
			<div className="border-b border-line px-4 py-3 sm:px-5">
				<h2 id="mandar">Mandar datos</h2>
				<p className="mt-1 text-sm text-fg-muted">
					Cambia lo que muestra la plantilla activa. Si la pantalla está desconectada, recibe los datos al conectarse.
				</p>
			</div>
			{docs.isPending && (
				<div className="px-4 sm:px-5">
					<Loading />
				</div>
			)}
			{docs.error && (
				<div className="space-y-2 p-4 sm:p-5">
					<Problems lines={['No se pudo leer qué datos acepta la plantilla.', ...api.errorLines(docs.error)]} />
					<button type="button" className="btn btn-secondary" onClick={() => void docs.refetch()}>
						Reintentar
					</button>
				</div>
			)}
			{docs.data && <Form key={docs.data.templateId} d={d} docs={docs.data} />}
		</section>
	)
}

function Form({ d, docs }: { d: D; docs: Docs }) {
	const qc = useQueryClient()
	const copy = useCopy()
	// Solo lo que el usuario ha tocado: el resto sigue al valor que llega en vivo, así que lo que escribe no se pisa
	const [draft, setDraft] = useState<Record<string, string | boolean>>({})
	const fields = [...docs.vars, ...docs.lists]
	const current = (f: DocVar | DocList): string | boolean => {
		const v = Object.hasOwn(d.vars, f.name) ? d.vars[f.name] : f.initial
		return text(v)
	}
	const shown = (f: DocVar | DocList) => draft[f.name] ?? current(f)
	const touched = fields.filter((f) => draft[f.name] !== undefined && draft[f.name] !== current(f))
	const parse = (f: DocVar | DocList) => parseInput(toField(f), String(shown(f)))

	const send = useMutation({
		mutationFn: (v: Record<string, Value>) => api.patchVars(d.deviceId, v),
		onSuccess: (_r, v) => {
			setDraft((old) => Object.fromEntries(Object.entries(old).filter(([k]) => !(k in v))))
			return qc.invalidateQueries({ queryKey: ['display', d.deviceId] })
		},
	})
	const sendEvent = useMutation({
		mutationFn: (e: { name: string }) => api.sendEvent(d.deviceId, e),
	})
	const preset = useMutation({
		mutationFn: async (p: Docs['presets'][number]) => {
			if (p.event) await api.sendEvent(d.deviceId, { name: p.event, ...(p.vars && { v: p.vars }) })
			else if (p.vars) await api.patchVars(d.deviceId, p.vars)
		},
		onSuccess: () => qc.invalidateQueries({ queryKey: ['display', d.deviceId] }),
	})

	const problems: string[] = []
	const values: Record<string, Value> = {}
	for (const f of touched) {
		const r = parse(f)
		if ('error' in r) problems.push(r.error)
		else values[f.name] = r.value as Value
	}
	const offline = !d.online
	const events = docs.listens.filter((l) => !docs.presets.some((p) => p.event === l.event))

	if (!fields.length && !docs.presets.length && !events.length)
		return (
			<div className="p-4 sm:p-5">
				<EmptyState icon="bolt" title="Esta plantilla no recibe datos">
					Lo que muestra no cambia desde aquí. Puedes elegir otra plantilla en la pestaña «Plantilla».
				</EmptyState>
			</div>
		)

	return (
		<div className="space-y-5 p-4 sm:p-5">
			{(docs.presets.length > 0 || events.length > 0) && (
				<div>
					<h3 className="mb-2 text-sm font-medium text-fg">Atajos</h3>
					<div className="flex flex-wrap gap-2">
						{docs.presets.map((p) => (
							<button
								key={p.name}
								type="button"
								className="btn btn-secondary"
								disabled={preset.isPending || (!!p.event && offline)}
								onClick={() => preset.mutate(p)}
							>
								{p.name}
							</button>
						))}
						{events.map((e) => (
							<button
								key={e.event}
								type="button"
								className="btn btn-ghost"
								disabled={sendEvent.isPending || offline}
								onClick={() => sendEvent.mutate({ name: e.event })}
							>
								{e.label ?? `Evento ${e.event}`}
							</button>
						))}
					</div>
					{offline && (docs.presets.some((p) => p.event) || events.length > 0) && (
						<p className="mt-2 text-sm text-fg-muted">
							Los atajos con evento necesitan la pantalla conectada: un evento no se guarda para después.
						</p>
					)}
					<Status m={preset} text="Atajo enviado." />
					<Status m={sendEvent} text="Evento enviado." />
				</div>
			)}

			{fields.length > 0 && (
				<form
					className="space-y-4"
					aria-label="Datos de la plantilla"
					onSubmit={(e) => {
						e.preventDefault()
						if (!problems.length && touched.length) send.mutate(values)
					}}
				>
					<ul className="divide-y divide-line">
						{fields.map((f) => (
							<Row
								key={f.name}
								d={d}
								f={f}
								value={shown(f)}
								changed={draft[f.name] !== undefined && draft[f.name] !== current(f)}
								error={(() => {
									const r = draft[f.name] === undefined ? undefined : parse(f)
									return r && 'error' in r ? r.error : undefined
								})()}
								onChange={(v) => setDraft({ ...draft, [f.name]: v })}
								onSend={(v) => send.mutate({ [f.name]: v })}
								onReset={() => send.mutate({ [f.name]: null })}
								sending={send.isPending}
								copy={copy}
							/>
						))}
					</ul>
					<Problems lines={api.errorLines(send.error, EXPLAIN)} />
					<div className="flex flex-wrap items-center justify-end gap-3">
						<Status m={send} text="Datos enviados." />
						<button className="btn btn-primary" disabled={!touched.length || problems.length > 0 || send.isPending}>
							Enviar todo{touched.length > 1 ? ` (${touched.length})` : ''}
						</button>
					</div>
				</form>
			)}
			<Problems lines={[...api.errorLines(preset.error, EXPLAIN), ...api.errorLines(sendEvent.error, EXPLAIN)]} />
		</div>
	)
}

function Row({
	d,
	f,
	value,
	changed,
	error,
	onChange,
	onSend,
	onReset,
	sending,
	copy,
}: {
	d: D
	f: DocVar | DocList
	value: string | boolean
	changed: boolean
	error: string | undefined
	onChange: (v: string | boolean) => void
	onSend: (v: Value) => void
	onReset: () => void
	sending: boolean
	copy: ReturnType<typeof useCopy>
}) {
	const field = toField(f)
	const id = `dato-${f.name}`
	const hint = `${id}-ayuda`
	const parsed = parseInput(field, String(value))
	const example = varsExample(d.deviceId, { [f.name]: f.example })
	const initial = 'size' in f ? f.initial.join(', ') : f.initial

	return (
		<li className="space-y-2 py-4 first:pt-0 last:pb-0">
			<div className="flex flex-wrap items-baseline justify-between gap-x-3">
				<label htmlFor={id} className="text-sm font-medium text-fg">
					{field.label}
				</label>
				{'persist' in f && f.persist && <span className="badge">Se guarda en la pantalla</span>}
			</div>
			<div className="flex flex-wrap items-center gap-2">
				<div className="min-w-0 flex-1 basis-48">
					{field.type === 'bool' ? (
						<div className="flex items-center gap-3">
							<Switch
								checked={value === true}
								label={field.label}
								onChange={() => onChange(value !== true)}
							/>
							<span className="text-sm text-fg-muted">{value === true ? 'Sí' : 'No'}</span>
						</div>
					) : field.type === 'options' ? (
						<select id={id} aria-describedby={hint} value={String(value)} onChange={(e) => onChange(e.target.value)}>
							{field.options!.map((o) => (
								<option key={String(o)} value={String(o)}>
									{String(o)}
								</option>
							))}
						</select>
					) : field.type === 'color' ? (
						<div className="flex items-center gap-2">
							<input
								id={id}
								type="color"
								aria-describedby={hint}
								className="h-11 w-14 p-1"
								value={/^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : '#000000'}
								onChange={(e) => onChange(e.target.value)}
							/>
							<span className="mono">{String(value)}</span>
						</div>
					) : field.type === 'number' ? (
						<div className="space-y-1">
							<input
								id={id}
								type="number"
								inputMode="decimal"
								aria-describedby={hint}
								aria-invalid={!!error}
								min={field.min}
								max={field.max}
								step={field.step ?? 'any'}
								value={String(value)}
								onChange={(e) => onChange(e.target.value)}
							/>
							{field.min !== undefined && field.max !== undefined && (
								<input
									type="range"
									aria-label={`${field.label}: deslizador`}
									min={field.min}
									max={field.max}
									step={field.step ?? 'any'}
									value={'value' in parsed ? Number(parsed.value) : field.min}
									className="w-full"
									onChange={(e) => onChange(e.target.value)}
								/>
							)}
						</div>
					) : (
						<input
							id={id}
							aria-describedby={hint}
							aria-invalid={!!error}
							autoComplete="off"
							value={String(value)}
							placeholder={field.type === 'numbers' ? '1, 2, 3' : undefined}
							onChange={(e) => onChange(e.target.value)}
						/>
					)}
				</div>
				<button
					type="button"
					className={changed ? 'btn btn-primary' : 'btn btn-secondary'}
					disabled={sending || !changed || !('value' in parsed)}
					aria-label={`Enviar ${field.label}`}
					onClick={() => 'value' in parsed && onSend(parsed.value as Value)}
				>
					Enviar
				</button>
			</div>
			<p id={hint} className="text-xs text-fg-muted">
				{f.desc && <>{f.desc} </>}
				{field.type === 'number' && (field.min !== undefined || field.max !== undefined) && (
					<>Entre {field.min ?? '…'} y {field.max ?? '…'}. </>
				)}
				Valor inicial: {String(initial) === '' ? '(vacío)' : String(initial)}.
			</p>
			{error && (
				<p role="alert" className="text-sm text-danger-fg">
					{error}
				</p>
			)}
			<details className="text-xs text-fg-muted">
				<summary className="cursor-pointer">Ejemplo y copiar</summary>
				<pre className="mono mt-2 overflow-x-auto whitespace-pre-wrap break-all">{example.curl}</pre>
				<div className="mt-2 flex flex-wrap gap-2">
					<button type="button" className="btn btn-ghost" onClick={() => void copy(example.curl, 'el ejemplo (curl)')}>
						Copiar ejemplo (curl)
					</button>
					<button type="button" className="btn btn-ghost" onClick={() => void copy(example.mcp, 'el ejemplo para IA')}>
						Copiar para IA
					</button>
					{JSON.stringify(f.initial) !== JSON.stringify(Object.hasOwn(d.vars, f.name) ? d.vars[f.name] : f.initial) && (
						<button type="button" className="btn btn-ghost" disabled={sending} onClick={onReset}>
							Volver al valor inicial
						</button>
					)}
				</div>
			</details>
		</li>
	)
}
