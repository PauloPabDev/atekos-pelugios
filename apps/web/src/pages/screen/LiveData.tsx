// Los datos en vivo de una plantilla dichos en una frase: cada palabra en tinta se toca, cambia y sale sola. Vale para
// el dueño y para el invitado; lo que falte (datos, eventos, ejemplo) es porque no tiene ese permiso.
import { Fragment, useId, useState, type ReactNode } from 'react'
import {
	deriveTemplateDocs,
	type DocList,
	type DocVar,
	type TemplateDocs,
	type TemplateV2,
	type VarsValue,
} from '@atekos/shared/v2'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { Bandeja } from '../../dicho/Bandeja'
import { colorName, isHex, TONES } from '../../dicho/color'
import { Palabra } from '../../dicho/Palabra'
import { EXPLAIN } from '../display/common'
import { useCopy } from '../display/copy'
import { fieldText, parseInput, type Field } from '../display/studio/control'
import type { AutoSend, SendStatus, Value } from './useAutoSend'

type Entry = DocVar | DocList
type Example = (vars: Record<string, unknown>) => { curl: string; mcp: string }

// Cuánto se espera tras el último toque antes de enviar
const DELAY: Record<Field['type'], number> = { bool: 0, options: 0, color: 300, number: 500, numbers: 700, text: 700 }
// Con más datos que estos, la frase lleva los primeros y el resto va debajo
const IN_PHRASE = 6

function toField(v: Entry): Field {
	const label = v.label ?? v.name.charAt(0).toUpperCase() + v.name.slice(1).replace(/_/g, ' ')
	if ('size' in v) return { name: v.name, label, type: 'numbers' }
	return {
		name: v.name,
		label,
		// sin `ui.inputs`, un texto con forma de color se cambia como color
		type: v.options?.length
			? 'options'
			: v.type === 'any' || v.type === 'text'
				? isHex(v.initial)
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
/** Cómo va el último envío, para el pie de la placa */
export const sendNote = (s: SendStatus) => (s.kind === 'idle' || s.kind === 'error' ? undefined : MESSAGE[s.kind])

const number = (n: number) => n.toLocaleString('es-CO', { maximumFractionDigits: 6 })

/** El valor como se lee en la frase */
function say(field: Field, value: string | boolean): string {
	if (field.type === 'bool') return 'sí'
	const text = String(value)
	if (field.type === 'color') return isHex(text) ? colorName(text) : text || '…'
	if (field.type === 'number' && text.trim() !== '' && Number.isFinite(Number(text))) return number(Number(text))
	return text || '…'
}

// Parte la frase de la plantilla: texto suelto y datos, con la puntuación pegada a su palabra
type Piece = string | { name: string; before: string; after: string }
export function pieces(frase: string): Piece[] {
	const out: Piece[] = []
	let last = 0
	for (const m of frase.matchAll(/([«¿¡(]*)\{([^{}]*)\}([.,;:!?…»)]*)/g)) {
		out.push(frase.slice(last, m.index), { before: m[1]!, name: m[2]!, after: m[3]! })
		last = m.index + m[0].length
	}
	out.push(frase.slice(last))
	return out.filter((p) => p !== '')
}

export function LiveData({
	docs,
	frase,
	vars,
	online,
	auto,
	canData = true,
	onEvent,
	example,
}: {
	docs: TemplateDocs
	/** `ui.frase` de la plantilla; sin ella se arma con las etiquetas */
	frase?: string | undefined
	vars: Record<string, VarsValue>
	online: boolean
	auto: AutoSend
	canData?: boolean
	/** ausente: no puede mandar eventos */
	onEvent?: (event: { name: string; v?: Record<string, unknown> }) => void
	example?: Example
}) {
	const [open, setOpen] = useState<string>()
	const [touched, setTouched] = useState(false)
	const fields: Entry[] = [...docs.vars, ...docs.lists]
	const byName = new Map(fields.map((f) => [f.name, f]))
	const presets = docs.presets.filter((p) => (p.event ? !!onEvent && (!p.vars || canData) : canData))
	const events = onEvent ? docs.listens.filter((l) => !docs.presets.some((p) => p.event === l.event)) : []
	const { status } = auto

	const valueOf = (f: Entry) => auto.drafts[f.name] ?? asDraft(stored(vars, f))
	const set = (f: Entry, raw: string | boolean, live = false) => {
		const field = toField(f)
		const r = parseInput(field, String(raw))
		setTouched(true)
		auto.edit(f.name, raw, 'value' in r ? (r.value as Value) : undefined, live ? 0 : DELAY[field.type], live)
	}
	const close = () => {
		setOpen(undefined)
		auto.flush()
	}

	const word = (f: Entry): ReactNode => {
		const field = toField(f)
		const value = valueOf(f)
		const text = say(field, value)
		// sin permiso se lee igual, pero no es una palabra que se toque
		if (!canData) return <strong className="font-extrabold">{field.type === 'bool' && !value ? 'no' : text}</strong>
		if (field.type === 'bool')
			return (
				<button
					type="button"
					className="w"
					aria-label={`${field.label}: ${text}`}
					aria-pressed={value === true}
					onClick={() => set(f, value !== true)}
				>
					{text}
				</button>
			)
		const n = field.type === 'number' ? Number(value) : NaN
		return (
			<Palabra
				text={text}
				label={field.label}
				open={open === f.name}
				number={
					Number.isFinite(n)
						? {
								value: n,
								min: field.min,
								max: field.max,
								step: field.step || 1,
								onChange: (v) => set(f, String(v), true),
							}
						: undefined
				}
				onClick={() => setOpen(open === f.name ? undefined : f.name)}
			/>
		)
	}

	const parts = frase ? pieces(frase) : []
	const said = new Set(parts.flatMap((p) => (typeof p === 'string' ? [] : [p.name])))
	const inPhrase = frase ? [] : fields.slice(0, IN_PHRASE)
	const rest = frase ? fields.filter((f) => !said.has(f.name)) : fields.slice(IN_PHRASE)
	const active = open === undefined ? undefined : byName.get(open)

	return (
		<div className="space-y-5">
			{!fields.length && <p className="media">Esta plantilla no tiene datos que cambiar.</p>}
			{frase ? (
				<p className="frase">
					{parts.map((p, i) => {
						if (typeof p === 'string') return <Fragment key={i}>{p}</Fragment>
						const f = byName.get(p.name)
						if (!f) return <Fragment key={i}>{`${p.before}{${p.name}}${p.after}`}</Fragment>
						const glued = (p.before || p.after) && String(valueOf(f)).length <= 12
						return (
							<span key={i} className={glued ? 'whitespace-nowrap' : undefined}>
								{p.before}
								{word(f)}
								{p.after}
							</span>
						)
					})}
				</p>
			) : (
				inPhrase.length > 0 && (
					<p className="frase">
						{inPhrase.map((f) => (
							<Fragment key={f.name}>
								{toField(f).label}: <span>{word(f)}.</span>{' '}
							</Fragment>
						))}
					</p>
				)
			)}
			{rest.length > 0 && (
				<ul aria-label="Más datos" className="media space-y-2">
					{rest.map((f) => (
						<li key={f.name}>
							{toField(f).label}: {word(f)}
						</li>
					))}
				</ul>
			)}
			{fields.length > 0 && !canData && (
				<p className="text-fg-muted">No tienes permiso para cambiar estos datos: pídeselo al dueño.</p>
			)}
			{canData && fields.length > 0 && !touched && !active && (
				<p className="text-fg-muted">Toca una palabra, o arrastra un número hacia los lados.</p>
			)}

			{status.kind === 'error' && (
				<div className="space-y-2">
					<Problems lines={['No se pudo enviar el cambio.', ...api.errorLines(status.error, EXPLAIN)]} />
					<button type="button" className="btn btn-secondary" onClick={auto.flush}>
						Reintentar
					</button>
				</div>
			)}

			{active && (
				<>
					<Bandeja key={active.name} title={toField(active).label} onClose={close}>
						<Editor
							f={active}
							value={valueOf(active)}
							draft={auto.drafts[active.name]}
							set={(raw, live) => set(active, raw, live)}
							changed={JSON.stringify(active.initial) !== JSON.stringify(stored(vars, active))}
							reset={() => auto.put({ [active.name]: null })}
							flush={auto.flush}
							sample={example?.({ [active.name]: active.example })}
						/>
					</Bandeja>
					{/* en el móvil la bandeja tapa el final: se deja sitio para bajar hasta él */}
					<div aria-hidden="true" className="h-[40dvh] lg:hidden" />
				</>
			)}

			{(presets.length > 0 || events.length > 0) && (
				<div>
					<h3 className="mb-2">Atajos</h3>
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

// Lo que va dentro de la bandeja para cambiar un dato, según su tipo
function Editor({
	f,
	value,
	draft,
	set,
	changed,
	reset,
	flush,
	sample,
}: {
	f: Entry
	value: string | boolean
	draft: string | boolean | undefined
	set: (raw: string, live?: boolean) => void
	changed: boolean
	reset: () => void
	flush: () => void
	sample: ReturnType<Example> | undefined
}) {
	const copy = useCopy()
	const field = toField(f)
	const id = useId()
	const hint = `${id}-ayuda`
	const problem = `${id}-error`
	const text = String(value)
	const parsed = parseInput(field, text)
	const error = draft !== undefined && 'error' in parsed ? parsed.error : undefined
	const initial = 'size' in f ? f.initial.join(', ') : f.initial
	const bounded = field.min !== undefined && field.max !== undefined
	const step = field.step || 1
	const current = 'value' in parsed ? Number(parsed.value) : (field.min ?? 0)
	const bump = (sign: number) =>
		set(String(Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, current + sign * step))), true)
	const common = {
		'aria-label': field.label,
		'aria-describedby': error ? `${problem} ${hint}` : hint,
		'aria-invalid': !!error,
		onBlur: flush,
	}

	return (
		<div className="space-y-3">
			{field.type === 'options' ? (
				<div className="flex flex-wrap gap-2">
					{field.options!.map((o) => (
						<button
							key={String(o)}
							type="button"
							className={String(o) === text ? 'btn btn-primary' : 'btn btn-secondary'}
							aria-pressed={String(o) === text}
							onClick={() => set(String(o))}
						>
							{String(o)}
						</button>
					))}
				</div>
			) : field.type === 'color' ? (
				<>
					<div className="grid grid-cols-6 gap-2">
						{TONES.map(([name, hex]) => (
							<button
								key={hex}
								type="button"
								aria-label={name}
								aria-pressed={text.toLowerCase() === hex}
								style={{ background: hex }}
								className="grid h-14 cursor-pointer place-items-center rounded-[0.875rem] text-2xl font-extrabold text-[#15102b] aria-pressed:shadow-[0_0_0_3px_var(--ink),0_0_0_6px_var(--g)]"
								onClick={() => set(hex)}
							>
								{text.toLowerCase() === hex && <span aria-hidden="true">✓</span>}
							</button>
						))}
					</div>
					<label className="flex min-h-11 items-center gap-3 font-semibold">
						Otro color
						<input
							{...common}
							aria-label={`${field.label}: otro color`}
							type="color"
							className="h-11 w-16 cursor-pointer"
							value={isHex(text) ? text : '#000000'}
							onChange={(e) => set(e.target.value, true)}
						/>
					</label>
				</>
			) : field.type === 'number' ? (
				<>
					<div className="grid grid-cols-[3.5rem_minmax(0,1fr)_3.5rem] items-center gap-2.5">
						<button
							type="button"
							className="btn btn-secondary h-14 px-0 text-2xl"
							aria-label={`Quitar ${number(step)}`}
							onClick={() => bump(-1)}
						>
							−
						</button>
						<input
							{...common}
							data-foco
							type="number"
							inputMode="decimal"
							min={field.min}
							max={field.max}
							step={field.step ?? 'any'}
							className="text-center font-pixel !text-3xl !h-14"
							value={text}
							onChange={(e) => set(e.target.value)}
						/>
						<button
							type="button"
							className="btn btn-secondary h-14 px-0 text-2xl"
							aria-label={`Sumar ${number(step)}`}
							onClick={() => bump(1)}
						>
							+
						</button>
					</div>
					{bounded && (
						<input
							type="range"
							aria-label={`${field.label}: deslizador`}
							min={field.min}
							max={field.max}
							step={field.step ?? 'any'}
							value={current}
							onChange={(e) => set(e.target.value, true)}
						/>
					)}
				</>
			) : (
				<input
					{...common}
					data-foco
					autoComplete="off"
					enterKeyHint="done"
					className="font-pixel !text-3xl !h-14"
					value={text}
					placeholder={field.type === 'numbers' ? '1, 2, 3' : undefined}
					onChange={(e) => set(e.target.value)}
				/>
			)}
			{error && (
				<p id={problem} role="alert" className="alert alert-error">
					{error}
				</p>
			)}
			<p id={hint} className="text-sm">
				{f.desc && <>{f.desc} </>}
				{field.type === 'number' && (field.min !== undefined || field.max !== undefined) && (
					<>
						Entre {field.min ?? '…'} y {field.max ?? '…'}.{' '}
					</>
				)}
				Valor inicial: {String(initial) === '' ? '(vacío)' : say(field, String(initial))}.
				{'persist' in f && f.persist && <> Se guarda en la pantalla.</>}
			</p>
			{changed && (
				<button type="button" className="btn btn-ghost -ml-3" onClick={reset}>
					Volver al valor inicial
				</button>
			)}
			{sample && (
				<details className="text-sm">
					<summary>
						Ejemplo y copiar<span className="sr-only"> ({field.label})</span>
					</summary>
					<pre className="mono mt-2 overflow-x-auto break-all whitespace-pre-wrap">{sample.curl}</pre>
					<div className="mt-2 flex flex-wrap gap-2">
						<button type="button" className="btn btn-ghost" onClick={() => void copy(sample.curl, 'el ejemplo (curl)')}>
							Copiar ejemplo (curl)
						</button>
						<button type="button" className="btn btn-ghost" onClick={() => void copy(sample.mcp, 'el ejemplo para IA')}>
							Copiar para IA
						</button>
					</div>
				</details>
			)}
		</div>
	)
}
