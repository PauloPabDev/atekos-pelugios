// Los datos en vivo de una plantilla: un control por dato, sin botón de enviar. Vale para el dueño y para el invitado;
// lo que falte (datos, eventos, ejemplo) es porque no tiene ese permiso.
import { useId } from 'react'
import {
	deriveTemplateDocs,
	type DocList,
	type DocVar,
	type TemplateDocs,
	type TemplateV2,
	type VarsValue,
} from '@atekos/shared/v2'
import { Problems } from '../../components/Problems'
import { EmptyState, Switch } from '../../components/ui'
import { EXPLAIN } from '../display/common'
import { useCopy } from '../display/copy'
import { fieldText, parseInput, type Field } from '../display/studio/control'
import * as api from '../../api'
import type { AutoSend, SendStatus, Value } from './useAutoSend'

type Entry = DocVar | DocList
type Example = (vars: Record<string, unknown>) => { curl: string; mcp: string }

// Cuánto se espera tras el último toque antes de enviar
const DELAY: Record<Field['type'], number> = { bool: 0, options: 0, color: 300, number: 500, numbers: 700, text: 700 }

const isColor = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)

function toField(v: Entry): Field {
	if ('size' in v) return { name: v.name, label: v.label ?? v.name, type: 'numbers' }
	return {
		name: v.name,
		label: v.label ?? v.name,
		// sin `ui.inputs`, un texto con forma de color se cambia con el selector de color
		type: v.options?.length
			? 'options'
			: v.type === 'any' || v.type === 'text'
				? isColor(v.initial)
					? 'color'
					: 'text'
				: v.type,
		min: v.min,
		max: v.max,
		step: v.step,
		options: v.options,
	}
}

const stored = (vars: Record<string, VarsValue>, f: Entry): VarsValue =>
	Object.hasOwn(vars, f.name) ? vars[f.name]! : f.initial
const asDraft = (v: VarsValue) => (typeof v === 'boolean' ? v : fieldText(v))

export const templateDocs = (template: TemplateV2) => deriveTemplateDocs(template)

/** El color que la plantilla puesta tiene como dato, si tiene alguno */
export function colorOf(docs: TemplateDocs, vars: Record<string, unknown>) {
	const v = docs.vars.find((v) => toField(v).type === 'color')
	return v && (vars[v.name] ?? v.initial)
}

/** Lo que se está escribiendo y ya vale: la vista previa lo enseña antes de que llegue la respuesta */
export function preview(docs: TemplateDocs, drafts: AutoSend['drafts']) {
	const out: Record<string, VarsValue> = {}
	for (const f of [...docs.vars, ...docs.lists]) {
		const draft = drafts[f.name]
		if (draft === undefined) continue
		const r = parseInput(toField(f), String(draft))
		if ('value' in r) out[f.name] = r.value
	}
	return out
}

const MESSAGE: Record<Exclude<SendStatus['kind'], 'idle' | 'error'>, string> = {
	sending: 'Enviando…',
	arrived: '✓ Llegó a la pantalla',
	sent: '✓ Enviado a la pantalla',
	saved: '✓ Guardado. Llegará cuando la pantalla se conecte',
}

export function LiveData({
	docs,
	vars,
	online,
	auto,
	canData = true,
	onEvent,
	example,
}: {
	docs: TemplateDocs
	vars: Record<string, VarsValue>
	online: boolean
	auto: AutoSend
	canData?: boolean
	/** ausente: no puede mandar eventos */
	onEvent?: (event: { name: string; v?: Record<string, unknown> }) => void
	example?: Example
}) {
	const fields: Entry[] = canData ? [...docs.vars, ...docs.lists] : []
	const presets = docs.presets.filter((p) => (p.event ? !!onEvent && (!p.vars || canData) : canData))
	const events = onEvent ? docs.listens.filter((l) => !docs.presets.some((p) => p.event === l.event)) : []
	const { status } = auto

	if (!fields.length && !presets.length && !events.length)
		return (
			<div className="p-4 sm:p-5">
				<EmptyState icon="bolt" title="Aquí no hay nada que cambiar">
					{docs.vars.length || docs.lists.length
						? 'No tienes permiso para cambiar estos datos: pídeselo al dueño.'
						: 'Esta plantilla no recibe datos.'}
				</EmptyState>
			</div>
		)

	return (
		<div className="space-y-5 p-4 sm:p-5">
			{fields.length > 0 && (
				<form
					aria-label="Datos de la plantilla"
					onSubmit={(e) => {
						e.preventDefault()
						auto.flush()
					}}
				>
					<ul className="divide-y divide-line">
						{fields.map((f) => (
							<Row key={f.name} f={f} vars={vars} auto={auto} example={example} />
						))}
					</ul>
					{/* Intro en un campo envía ya */}
					<button type="submit" className="sr-only" tabIndex={-1}>
						Enviar ahora
					</button>
				</form>
			)}

			{/* Siempre en la página: una región viva que aparece a la vez que su texto no se anuncia */}
			{fields.length > 0 && (
				<p role="status" className="min-h-5 text-sm font-medium text-success-fg empty:-mb-2">
					{status.kind !== 'idle' && status.kind !== 'error' && MESSAGE[status.kind]}
				</p>
			)}
			{status.kind === 'error' && (
				<div className="space-y-2">
					<Problems lines={['No se pudo enviar el cambio.', ...api.errorLines(status.error, EXPLAIN)]} />
					<button type="button" className="btn btn-secondary" onClick={auto.flush}>
						Reintentar
					</button>
				</div>
			)}

			{(presets.length > 0 || events.length > 0) && (
				<div>
					<h3 className="mb-2 text-sm font-medium text-fg">Atajos</h3>
					<div className="flex flex-wrap gap-2">
						{presets.map((p) => (
							<button
								key={p.name}
								type="button"
								className="btn btn-secondary"
								disabled={!!p.event && !online}
								onClick={() =>
									p.event ? onEvent!({ name: p.event, ...(p.vars && { v: p.vars }) }) : auto.put(p.vars!)
								}
							>
								{p.name}
							</button>
						))}
						{events.map((e) => (
							<button
								key={e.event}
								type="button"
								className="btn btn-secondary"
								disabled={!online}
								onClick={() => onEvent!({ name: e.event })}
							>
								{e.label ?? `Evento ${e.event}`}
							</button>
						))}
					</div>
					{!online && (presets.some((p) => p.event) || events.length > 0) && (
						<p className="mt-2 text-sm text-fg-muted">
							Los atajos con evento necesitan la pantalla conectada: un evento no se guarda para después.
						</p>
					)}
				</div>
			)}
		</div>
	)
}

function Row({
	f,
	vars,
	auto,
	example,
}: {
	f: Entry
	vars: Record<string, VarsValue>
	auto: AutoSend
	example: Example | undefined
}) {
	const copy = useCopy()
	const field = toField(f)
	const id = useId()
	const hint = `${id}-ayuda`
	const problem = `${id}-error`
	const value = auto.drafts[f.name] ?? asDraft(stored(vars, f))
	const parsed = parseInput(field, String(value))
	const error = auto.drafts[f.name] !== undefined && 'error' in parsed ? parsed.error : undefined
	const sample = example?.({ [f.name]: f.example })
	const initial = 'size' in f ? f.initial.join(', ') : f.initial

	const set = (raw: string | boolean, delay = DELAY[field.type]) => {
		const r = parseInput(field, String(raw))
		auto.edit(f.name, raw, 'value' in r ? (r.value as Value) : undefined, delay)
	}
	const common = {
		id,
		'aria-describedby': error ? `${problem} ${hint}` : hint,
		'aria-invalid': !!error,
		onBlur: () => auto.flush(),
	}

	return (
		<li className="space-y-2 py-4 first:pt-0 last:pb-0">
			<div className="flex flex-wrap items-baseline justify-between gap-x-3">
				{field.type === 'bool' ? (
					<span className="text-sm font-medium text-fg">{field.label}</span>
				) : (
					<label htmlFor={id} className="text-sm font-medium text-fg">
						{field.label}
					</label>
				)}
				{'persist' in f && f.persist && <span className="badge">Se guarda en la pantalla</span>}
			</div>
			{field.type === 'bool' ? (
				<div className="flex items-center gap-3">
					<Switch checked={value === true} label={field.label} onChange={() => set(value !== true)} />
					<span className="text-sm text-fg-muted" aria-hidden="true">
						{value === true ? 'Sí' : 'No'}
					</span>
				</div>
			) : field.type === 'options' ? (
				<select {...common} value={String(value)} onChange={(e) => set(e.target.value)}>
					{field.options!.map((o) => (
						<option key={String(o)} value={String(o)}>
							{String(o)}
						</option>
					))}
				</select>
			) : field.type === 'color' ? (
				<div className="flex items-center gap-2">
					<input
						{...common}
						type="color"
						className="h-11 w-14 cursor-pointer rounded-md border border-field p-1"
						value={isColor(value) ? String(value) : '#000000'}
						onChange={(e) => set(e.target.value)}
					/>
					<span className="mono">{String(value)}</span>
				</div>
			) : field.type === 'number' ? (
				<div className="space-y-1">
					<input
						{...common}
						type="number"
						inputMode="decimal"
						min={field.min}
						max={field.max}
						step={field.step ?? 'any'}
						value={String(value)}
						onChange={(e) => set(e.target.value)}
					/>
					{field.min !== undefined && field.max !== undefined && (
						<input
							type="range"
							aria-label={`${field.label}: deslizador`}
							min={field.min}
							max={field.max}
							step={field.step ?? 'any'}
							value={'value' in parsed ? Number(parsed.value) : field.min}
							onChange={(e) => set(e.target.value, 300)}
						/>
					)}
				</div>
			) : (
				<input
					{...common}
					autoComplete="off"
					value={String(value)}
					placeholder={field.type === 'numbers' ? '1, 2, 3' : undefined}
					onChange={(e) => set(e.target.value)}
				/>
			)}
			<p id={hint} className="text-xs text-fg-muted">
				{f.desc && <>{f.desc} </>}
				{field.type === 'number' && (field.min !== undefined || field.max !== undefined) && (
					<>
						Entre {field.min ?? '…'} y {field.max ?? '…'}.{' '}
					</>
				)}
				Valor inicial: {String(initial) === '' ? '(vacío)' : String(initial)}.
			</p>
			{error && (
				<p id={problem} role="alert" className="text-sm text-danger-fg">
					{error}
				</p>
			)}
			{sample && (
				<details className="text-xs text-fg-muted">
					<summary className="cursor-pointer">
						Ejemplo y copiar<span className="sr-only"> ({field.label})</span>
					</summary>
					<pre className="mono mt-2 overflow-x-auto whitespace-pre-wrap break-all">{sample.curl}</pre>
					<div className="mt-2 flex flex-wrap gap-2">
						<button type="button" className="btn btn-ghost" onClick={() => void copy(sample.curl, 'el ejemplo (curl)')}>
							Copiar ejemplo (curl)
						</button>
						<button type="button" className="btn btn-ghost" onClick={() => void copy(sample.mcp, 'el ejemplo para IA')}>
							Copiar para IA
						</button>
						{JSON.stringify(f.initial) !== JSON.stringify(stored(vars, f)) && (
							<button type="button" className="btn btn-ghost" onClick={() => auto.put({ [f.name]: null })}>
								Volver al valor inicial
							</button>
						)}
					</div>
				</details>
			)}
		</li>
	)
}
