// Las variables y los eventos de la plantilla puesta. Cada variable se cambia en su fila y sale sola. Vale para el dueño
// y para el invitado; lo que falte es porque no tiene ese permiso.
import { useId, useMemo } from 'react'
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
import { ago } from '../../labels'
import { isHex, TONES } from '../../ui/color'
import { Envio } from '../../ui/Estado'
import { Icono } from '../../ui/Icono'
import { EXPLAIN } from '../display/common'
import { fieldText, parseInput, type Field } from '../display/studio/control'
import type { AutoSend, Value } from './useAutoSend'

type Entry = DocVar | DocList

// Cuánto se espera tras el último toque antes de enviar
const DELAY: Record<Field['type'], number> = { bool: 0, options: 0, color: 300, number: 500, numbers: 700, text: 700 }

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

const number = (n: number) => n.toLocaleString('es-CO', { maximumFractionDigits: 6 })

export function Variables({
	docs,
	vars,
	auto,
	canData = true,
}: {
	docs: TemplateDocs
	vars: Record<string, VarsValue>
	auto: AutoSend
	canData?: boolean
}) {
	const fields: Entry[] = [...docs.vars, ...docs.lists]
	// Los atajos sin evento solo cambian datos: viven aquí. Los que disparan un evento, en «Eventos».
	const presets = canData ? docs.presets.filter((p) => !p.event && p.vars) : []
	const { status } = auto

	if (!fields.length) return <p>Esta plantilla no tiene variables que cambiar.</p>
	return (
		<section aria-label="Variables" className="filas">
			{!canData && <p>Puedes verlas. Para cambiarlas, pídele permiso al dueño.</p>}
			{fields.map((f) => (
				<Variable key={f.name} f={f} vars={vars} auto={auto} canData={canData} />
			))}
			{presets.length > 0 && (
				<div className="flex flex-wrap gap-2">
					{presets.map((p) => (
						<button key={p.name} type="button" className="btn btn-secondary" onClick={() => auto.put(p.vars!)}>
							{p.name}
						</button>
					))}
				</div>
			)}
			<Envio status={status} />
			{status.kind === 'error' && (
				<div className="grid justify-items-start gap-2">
					<Problems lines={['No se pudo enviar el cambio.', ...api.errorLines(status.error, EXPLAIN)]} />
					<button type="button" className="btn btn-secondary" onClick={auto.flush}>
						Reintentar
					</button>
				</div>
			)}
		</section>
	)
}

// Una variable: su nombre y su control, según el tipo
function Variable({
	f,
	vars,
	auto,
	canData,
}: {
	f: Entry
	vars: Record<string, VarsValue>
	auto: AutoSend
	canData: boolean
}) {
	const field = toField(f)
	const id = useId()
	const label = `${id}-nombre`
	const problem = `${id}-error`
	const draft = auto.drafts[f.name]
	const value = draft ?? asDraft(stored(vars, f))
	const text = String(value)
	const parsed = parseInput(field, text)
	const error = draft !== undefined && 'error' in parsed ? parsed.error : undefined
	const changed = JSON.stringify(f.initial) !== JSON.stringify(stored(vars, f))
	const step = field.step || 1
	const current = 'value' in parsed ? Number(parsed.value) : (field.min ?? 0)

	const set = (raw: string | boolean, live = false) => {
		const r = parseInput(field, String(raw))
		auto.edit(f.name, raw, 'value' in r ? (r.value as Value) : undefined, live ? 0 : DELAY[field.type], live)
	}
	const bump = (sign: number) =>
		set(String(Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, current + sign * step))), true)
	const common = {
		id,
		'aria-describedby': error ? problem : undefined,
		'aria-invalid': !!error,
		disabled: !canData,
		onBlur: auto.flush,
		onKeyDown: (e: { key: string }) => e.key === 'Enter' && auto.flush(),
	}

	return (
		<div className="fila">
			<div>
				{['number', 'text', 'numbers'].includes(field.type) ? (
					<label id={label} htmlFor={id} className="font-semibold wrap-anywhere">
						{field.label}
					</label>
				) : (
					<span id={label} className="font-semibold wrap-anywhere">
						{field.label}
					</span>
				)}
				{f.desc && <small className="block">{f.desc}</small>}
			</div>
			<div className={`control grid justify-items-end gap-2 ${field.type === 'bool' ? 'corto' : ''}`}>
				{field.type === 'bool' ? (
					<button
						type="button"
						role="switch"
						aria-checked={value === true}
						aria-labelledby={label}
						disabled={!canData}
						className="switch"
						onClick={() => set(value !== true)}
					>
						<span className="switch-track">
							<span className="switch-thumb" />
						</span>
					</button>
				) : field.type === 'options' ? (
					<div role="group" aria-labelledby={label} className="flex flex-wrap justify-end gap-2">
						{field.options!.map((o) => (
							<button
								key={String(o)}
								type="button"
								className="btn btn-secondary"
								aria-pressed={String(o) === text}
								disabled={!canData}
								onClick={() => set(String(o))}
							>
								{String(o)}
							</button>
						))}
					</div>
				) : field.type === 'color' ? (
					<div role="group" aria-labelledby={label} className="tonos justify-end">
						{TONES.map(([name, hex]) => (
							<button
								key={hex}
								type="button"
								aria-label={name}
								title={name}
								aria-pressed={text.toLowerCase() === hex}
								disabled={!canData}
								style={{ '--c': hex } as React.CSSProperties}
								onClick={() => set(hex)}
							>
								<Icono name="bien" />
							</button>
						))}
						<input
							type="color"
							aria-label={`${field.label}: otro color`}
							title="Otro color"
							disabled={!canData}
							className="h-11 w-11 cursor-pointer"
							value={isHex(text) ? text : '#000000'}
							onChange={(e) => set(e.target.value, true)}
							onBlur={auto.flush}
						/>
					</div>
				) : field.type === 'number' ? (
					<div className="contador w-full">
						<button
							type="button"
							className="btn btn-secondary"
							aria-label={`${field.label}: quitar ${number(step)}`}
							disabled={!canData}
							onClick={() => bump(-1)}
						>
							<Icono name="menos" />
						</button>
						<input
							{...common}
							type="number"
							inputMode="decimal"
							min={field.min}
							max={field.max}
							step={field.step ?? 'any'}
							value={text}
							onChange={(e) => set(e.target.value)}
						/>
						<button
							type="button"
							className="btn btn-secondary"
							aria-label={`${field.label}: sumar ${number(step)}`}
							disabled={!canData}
							onClick={() => bump(1)}
						>
							<Icono name="sumar" />
						</button>
					</div>
				) : (
					<input
						{...common}
						autoComplete="off"
						enterKeyHint="done"
						value={text}
						placeholder={field.type === 'numbers' ? '1, 2, 3' : undefined}
						onChange={(e) => set(e.target.value)}
					/>
				)}
				{error && (
					<p id={problem} role="alert" className="alert alert-error w-full">
						{error}
					</p>
				)}
				{canData && changed && (
					<button type="button" className="enlace nota" onClick={() => auto.put({ [f.name]: null })}>
						Volver al valor inicial
						<span className="sr-only"> de {field.label}</span>
					</button>
				)}
			</div>
		</div>
	)
}

/** Lo que la plantilla sabe recibir: cada evento con su botón para probarlo */
export function Eventos({
	docs,
	online,
	onEvent,
	canData = true,
	last = {},
}: {
	docs: TemplateDocs
	online: boolean
	onEvent: (event: { name: string; v?: Record<string, unknown> }) => void
	canData?: boolean
	/** cuándo se mandó cada evento por última vez, si se sabe */
	last?: Record<string, string>
}) {
	const rows = useMemo(() => {
		const presets = docs.presets
			.filter((p) => p.event && (!p.vars || canData))
			.map((p) => ({ key: `atajo:${p.name}`, label: p.name, name: p.event!, v: p.vars }))
		const listens = docs.listens
			.filter((l) => !docs.presets.some((p) => p.event === l.event))
			.map((l) => ({ key: l.event, label: l.label ?? l.event, name: l.event, v: undefined }))
		return [...presets, ...listens]
	}, [docs, canData])

	if (!rows.length) return <p>Esta plantilla no recibe eventos.</p>
	return (
		<section aria-label="Eventos" className="filas">
			{!online && (
				<p className="estado text-warning">
					<Icono name="espera" />
					Sin conexión: un evento no se guarda para después.
				</p>
			)}
			{rows.map((r) => (
				<div key={r.key} className="fila">
					<div>
						<span className="font-semibold wrap-anywhere">{r.label}</span>
						{last[r.name] && <small className="block">El último, {ago(last[r.name]!)}</small>}
					</div>
					{online && (
						<button
							type="button"
							className="btn btn-secondary"
							aria-label={`Probar ${r.label}`}
							onClick={() => onEvent({ name: r.name, ...(r.v && { v: r.v }) })}
						>
							Probar
						</button>
					)}
				</div>
			))}
		</section>
	)
}
