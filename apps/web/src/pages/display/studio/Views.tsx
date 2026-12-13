// Las pestañas de solo mirar de una pantalla 2.x: la réplica en vivo, el historial de plantillas y la ayuda
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import * as api from '../../../api'
import { Problems } from '../../../components/Problems'
import { fullDate } from '../../../labels'
import { NextSchedules } from '../../schedules/NextSchedules'
import { EXPLAIN, freeId, slug } from '../common'
import { EnginePreview } from '../EnginePreview'
import { fieldText, mirrorTemplate } from './control'

type Props = { d: api.DisplayDetailV2 }

// Cada 2 s mientras la pestaña del navegador está a la vista (react-query para el sondeo cuando no lo está)
const useDeviceState = (id: string) =>
	useQuery({ queryKey: ['display-state', id], queryFn: () => api.getDisplayState(id), refetchInterval: 2000 })

export function LiveV2({ d }: Props) {
	const query = useDeviceState(d.deviceId)
	const state = query.data?.state
	const online = query.data?.online ?? d.online
	// La pantalla puede estar mostrando otra plantilla guardada que la activa en el servidor
	const other = state?.tpl && state.tpl.id !== d.template.id ? state.tpl.id : ''
	const saved = useQuery({
		queryKey: ['display-template', d.deviceId, other],
		queryFn: () => api.getSavedTemplate(d.deviceId, other),
		enabled: !!other,
	})
	const template = (other && saved.data) || d.template
	const z = JSON.stringify(state?.z ?? {})
	const mirror = useMemo(() => mirrorTemplate(template, JSON.parse(z) as Record<string, number>), [template, z])
	const vars = useMemo(
		() => (state ? { ...state.vars, ...state.lists } : { ...d.vars, ...d.constants }),
		[state, d.vars, d.constants],
	)
	const rev = state?.tpl && d.templates.find((t) => t.id === state.tpl!.id)?.rev
	const facts: [string, string][] = state
		? [
				['Plantilla', state.tpl?.id ?? 'ninguna'],
				['Fotogramas por segundo', String(state.fps)],
				['Errores de la plantilla', String(state.errors)],
				['Brillo', `${state.brightness} %`],
				['Giro', `${state.rot}°`],
				['Encendida hace', `${Math.floor(state.uptime / 60)} min`],
				['Informado', query.data?.at ? fullDate(query.data.at) : 'sin fecha'],
			]
		: []

	return (
		<div className="grid gap-6 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-start lg:gap-8">
			<section aria-labelledby="vista">
				<h2 id="vista" className="mb-1 text-center lg:text-left">
					En la pantalla ahora
				</h2>
				<p className="mx-auto mb-3 max-w-xs text-center text-xs text-fg-muted lg:mx-0 lg:text-left">
					{state
						? 'Reconstrucción a partir del estado que informa la pantalla; no es una captura.'
						: 'La pantalla aún no ha informado su estado: se dibuja con lo guardado en el servidor.'}
				</p>
				<EnginePreview
					deviceId={d.deviceId}
					template={mirror}
					vars={vars}
					assets={d.assets}
					rot={state?.rot}
					zoom={2}
				/>
			</section>
			<div className="space-y-6">
				<Problems lines={api.errorLines(query.error ?? saved.error)} />
				<Problems lines={d.info?.problems?.map((p) => `La pantalla avisa: ${p.message}`) ?? []} />
				<section className="card" aria-labelledby="estado">
					<div className="flex items-center justify-between border-b border-line px-4 py-3 sm:px-5">
						<h2 id="estado">Estado</h2>
						<span className={online ? 'badge badge-success' : 'badge'}>{online ? 'Conectada' : 'Desconectada'}</span>
					</div>
					<div className="space-y-4 p-4 sm:p-5">
						{!online && state && (
							<p className="alert alert-warning">Es lo último que informó antes de desconectarse.</p>
						)}
						{rev && state?.tpl && rev !== state.tpl.rev && (
							<p className="alert alert-warning">La pantalla tiene otra versión de «{state.tpl.id}» que la guardada.</p>
						)}
						{state && (
							<>
								<dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
									{facts.map(([k, v]) => (
										<div key={k}>
											<dt className="text-fg-muted">{k}</dt>
											<dd className="font-medium break-words">{v}</dd>
										</div>
									))}
								</dl>
								<h3>Variables en la pantalla</h3>
								<ul className="space-y-1 text-sm">
									{Object.entries({ ...state.vars, ...state.lists }).map(([k, v]) => (
										<li key={k} className="break-words">
											<code>{k}</code>: {fieldText(v)}
										</li>
									))}
								</ul>
							</>
						)}
						{!state && <p className="text-sm text-fg-muted">Sin estado todavía.</p>}
					</div>
				</section>
				<Memory info={d.info} />
				<NextSchedules target={{ kind: 'display', id: d.deviceId }} />
			</div>
		</div>
	)
}

const kb = (bytes: number) => `${(bytes / 1024).toLocaleString('es', { maximumFractionDigits: 1 })} KB`

// Lo que admite la placa (hello.limits) y lo que tenía libre al informar (mem, firmware 2.3)
function Memory({ info }: { info: api.DisplayDetailV2['info'] }) {
	const { limits, mem } = info ?? {}
	if (!limits) return null
	const rows: [string, string | undefined][] = [
		['Plantilla máxima', limits.tpl === undefined ? undefined : kb(limits.tpl)],
		['Plantilla compilada', mem && kb(mem.arena)],
		['Variables', limits.vars === undefined ? undefined : `${limits.vars} como máximo`],
		['Imágenes', limits.assets === undefined ? undefined : `${kb(limits.assets)} como máximo`],
		['RAM libre', mem && `${kb(mem.heap)} (bloque mayor: ${kb(mem.block)})`],
		['Almacenamiento libre', mem && kb(mem.fs)],
	]
	return (
		<section className="card" aria-labelledby="memoria">
			<h2 id="memoria" className="border-b border-line px-4 py-3 sm:px-5">
				Memoria de la placa
			</h2>
			<div className="space-y-3 p-4 text-sm sm:p-5">
				<dl className="grid grid-cols-2 gap-x-4 gap-y-2">
					{rows.map(
						([k, v]) =>
							v && (
								<div key={k}>
									<dt className="text-fg-muted">{k}</dt>
									<dd className="font-medium">{v}</dd>
								</div>
							),
					)}
				</dl>
				{!mem && <p className="text-fg-muted">La RAM y el almacenamiento libres los informa el firmware 2.3.</p>}
			</div>
		</section>
	)
}

export function HistoryV2({ d }: Props) {
	const qc = useQueryClient()
	const state = useDeviceState(d.deviceId)
	const [confirming, setConfirming] = useState('')
	const base = `/displays/${d.deviceId}`
	const done = () => qc.invalidateQueries({ queryKey: ['display', d.deviceId] })
	const send = useMutation({
		mutationFn: (id: string) => api.patchDisplay(d.deviceId, { activeTemplateId: id }),
		onSuccess: done,
	})
	const del = useMutation({ mutationFn: (id: string) => api.deleteDisplayTemplate(d.deviceId, id), onSuccess: done })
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
	const reported = state.data?.state?.tpl?.id

	return (
		<section className="card" aria-labelledby="historial">
			<div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
				<div>
					<h2 id="historial">Plantillas guardadas</h2>
					<p className="mt-1 text-sm text-fg-muted">
						La pantalla muestra una cada vez. Las desactivadas se guardan, pero no se pueden enviar.
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<label className="field">
						Subir archivos .json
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
					<Link to={`${base}/plantillas/nueva`} className="btn btn-primary">
						Nueva plantilla
					</Link>
				</div>
			</div>
			<ul className="divide-y divide-line" aria-label="Plantillas guardadas">
				{d.templates.map((t) => {
					const active = t.id === d.activeTemplateId
					return (
						<li key={t.id} className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5">
							<div className="min-w-0 flex-1 basis-48">
								<p className="font-mono text-sm break-all">{t.id}</p>
								<p className="text-xs text-fg-muted">Versión {t.version}</p>
							</div>
							{active && <span className="badge badge-brand">Activa</span>}
							{t.enabled === false && <span className="badge">Desactivada</span>}
							{reported === t.id && <span className="badge badge-success">En la pantalla</span>}
							<Link to={`${base}/plantillas/${t.id}`} className="btn btn-secondary" aria-label={`Abrir ${t.id}`}>
								Abrir
							</Link>
							<button
								type="button"
								className="btn btn-secondary"
								aria-label={`${active ? 'Reenviar' : 'Enviar'} ${t.id}`}
								disabled={send.isPending || t.enabled === false}
								onClick={() => send.mutate(t.id)}
							>
								{active ? 'Reenviar' : 'Enviar a la pantalla'}
							</button>
							{!active && (
								<button
									type="button"
									className="btn btn-ghost"
									disabled={toggle.isPending}
									onClick={() => toggle.mutate({ id: t.id, enabled: t.enabled === false })}
								>
									{t.enabled === false ? 'Activar' : 'Desactivar'} <span className="sr-only">{t.id}</span>
								</button>
							)}
							{!active && (
								<button
									type="button"
									className={confirming === t.id ? 'btn btn-danger' : 'btn btn-ghost'}
									disabled={del.isPending}
									onClick={() => {
										if (confirming !== t.id) return setConfirming(t.id)
										setConfirming('')
										del.mutate(t.id)
									}}
								>
									{confirming === t.id ? `Sí, borrar ${t.id}` : `Borrar ${t.id}`}
								</button>
							)}
						</li>
					)
				})}
			</ul>
			<div className="px-4 pb-3 sm:px-5">
				<Problems
					lines={[
						...[send, del, toggle].flatMap((m) => api.errorLines(m.error, EXPLAIN)),
						...(load.data?.failed ?? []),
					]}
				/>
				<p role="status" className="pt-2 text-sm text-success-fg">
					{send.isSuccess && `Enviada «${send.variables}».`}
					{load.data?.saved.length ? ` Guardadas: ${load.data.saved.join(', ')}.` : ''}
				</p>
			</div>
		</section>
	)
}

const HELP: [string, string[]][] = [
	[
		'Cómo funciona',
		[
			'La pantalla guarda una plantilla (qué se ve y cómo reacciona) y la ejecuta sola. Desde aquí solo le mandas datos (variables) y eventos.',
			'Solo muestra una plantilla a la vez. En «Historial» eliges cuál.',
		],
	],
	[
		'Editor',
		[
			'Capas: la de arriba de la lista se pinta encima. Arrástralas o usa las flechas. El ojo las oculta.',
			'Elige una herramienta y arrastra sobre el lienzo. El lápiz crea un sprite de pixel art; el borrador quita píxeles de él.',
			'Con «Seleccionar», arrastra un elemento o muévelo con las flechas del teclado (Mayús: de 10 en 10). Supr lo borra. Ctrl+Z deshace.',
			'«Probar» ejecuta la plantilla en tu navegador, con botones, eventos y variables de prueba. «Código» es la misma plantilla en JSON.',
			'Nada llega a la pantalla hasta que pulsas «Guardar y enviar a la pantalla».',
		],
	],
	[
		'Expresiones',
		[
			'En casi cualquier propiedad puedes escribir «=» y una cuenta: =ventas*2, =$w/2, =loop(2000)*100.',
			'En los textos, las variables van entre llaves: Hola {nombre}.',
		],
	],
	[
		'Control y En vivo',
		[
			'«Control» tiene el formulario de la plantilla, sus botones, el brillo, el giro, los fps y las constantes de esta placa.',
			'«En vivo» reconstruye la imagen con lo que informa la pantalla. No es una foto: las animaciones pueden ir desfasadas.',
		],
	],
]

export function HelpV2() {
	return (
		<div className="max-w-2xl space-y-6">
			{HELP.map(([title, lines]) => (
				<section key={title}>
					<h2>{title}</h2>
					<ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-fg-muted">
						{lines.map((l) => (
							<li key={l}>{l}</li>
						))}
					</ul>
				</section>
			))}
			<p className="text-sm">
				<Link to="/contrato" className="link">
					Referencia completa del formato (contrato)
				</Link>
			</p>
		</div>
	)
}
