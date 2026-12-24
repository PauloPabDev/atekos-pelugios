// Las pestañas «Variables» y «Eventos» de una pantalla propia
import { useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import type { Send, TemplateAlert } from '@atekos/shared/v2'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { lastData } from '../../ui/Antes'
import { Icono } from '../../ui/Icono'
import { Eventos, preview, templateDocs, Variables } from '../screen/LiveData'
import { useAutoSend } from '../screen/useAutoSend'
import { LEVEL_BADGE, LEVEL_LABEL } from './alerts'
import { pressButton } from './client'
import { EXPLAIN } from './common'
import type { D } from './DisplayLayout'
import { DisplayPage, useMembers, useOnline } from './DisplayPage'
import type { PreviewApi } from './EnginePreview'
import { ManualEvent } from './ManualEvent'

const PRESS_EXPLAIN: Record<string, string> = {
	offline: 'La pantalla no está conectada: la pulsación solo se ha probado en la vista previa de tu navegador.',
	unsupported_by_device:
		'Esta pantalla necesita el firmware 2.4 para recibir pulsaciones desde aquí. La vista previa sí la ha recibido.',
	too_many_requests: 'Demasiadas pulsaciones seguidas: espera un momento.',
}

function useRefresh(d: D) {
	const qc = useQueryClient()
	return () => qc.invalidateQueries({ queryKey: ['display', d.deviceId] })
}

export function ScreenTab({ d }: { d: D }) {
	const online = useOnline(d)
	const docs = useMemo(() => templateDocs(d.template), [d.template])
	const auto = useAutoSend({
		online,
		send: (v) => api.patchVars(d.deviceId, v),
		state: () => api.getDisplayState(d.deviceId, true),
		refresh: useRefresh(d),
	})
	const members = useMembers(d.deviceId)
	const draft = useMemo(() => preview(docs, auto.drafts), [docs, auto.drafts])
	const last = lastData(members.data?.activity)

	return (
		<DisplayPage d={d} draft={draft}>
			<div className="fila">
				<h2 className="titulo">{d.template.ui?.title ?? d.template.id}</h2>
				<Link to={`/displays/${d.deviceId}/escena`} className="btn btn-primary" data-guia-destino="plantilla">
					<Icono name="plantillas" />
					Cambiar plantilla
				</Link>
			</div>
			<Variables docs={docs} vars={d.vars} auto={auto} />
			<div className="fila">
				<small>{last}</small>
				<Link to={`/displays/${d.deviceId}/automatizar`} className="btn btn-secondary">
					Mandarlas desde afuera
				</Link>
			</div>
		</DisplayPage>
	)
}

type Out = { id: number; text: string; level?: TemplateAlert['level'] }

export function EventosTab({ d }: { d: D }) {
	const sim = useRef<PreviewApi>(null)
	const online = useOnline(d)
	const docs = useMemo(() => templateDocs(d.template), [d.template])
	const refresh = useRefresh(d)
	const event = useMutation({
		mutationFn: (e: { name: string; v?: Record<string, unknown> }) => api.sendEvent(d.deviceId, e),
		onSuccess: refresh,
	})
	const press = useMutation({ mutationFn: (kind: 'short' | 'long') => pressButton(d.deviceId, kind) })
	const members = useMembers(d.deviceId)
	// el historial va de lo más nuevo a lo más viejo: vale la primera vez que aparece cada nombre
	const last: Record<string, string> = {}
	for (const a of members.data?.activity ?? []) if (a.action === 'envió el evento') last[a.detail] ??= a.at
	const [out, setOut] = useState<Out[]>([])
	const next = useRef(0)

	const onPress = (kind: 'short' | 'long') => {
		// Siempre se prueba en la vista previa; si la pantalla está conectada, también le llega a ella
		sim.current?.press(0, kind)
		if (online) press.mutate(kind)
		else press.reset()
	}
	const onOutput = ({ sends, alerts }: { sends: Send[]; alerts: TemplateAlert[] }) =>
		setOut((old) =>
			[
				...alerts.map((a) => ({ id: next.current++, text: a.msg || a.code, level: a.level })),
				...sends.map((s) => ({
					id: next.current++,
					text: `Mandó «${s.name}»${Object.keys(s.data).length ? ` ${JSON.stringify(s.data)}` : ''}`,
				})),
				...old,
			].slice(0, 5),
		)
	const label = (trigger: string) => docs.buttons.find((b) => b.trigger === trigger)?.label

	return (
		<DisplayPage d={d} sim={sim} onOutput={onOutput}>
			<h2 className="sr-only">Eventos</h2>
			<Eventos docs={docs} online={online} onEvent={(e) => event.mutate(e)} last={last} />
			<p role="status" className="estado text-success empty:hidden">
				{event.isSuccess && 'Evento enviado'}
			</p>
			<Problems lines={api.errorLines(event.error, EXPLAIN)} />

			<section aria-labelledby="boton" className="filas">
				<h2 id="boton">El botón de la pantalla</h2>
				{(
					[
						['short', 'Pulsación corta', 'btn0.short'],
						['long', 'Pulsación larga', 'btn0.long'],
					] as const
				).map(([kind, name, trigger]) => (
					<div key={kind} className="fila">
						<div>
							<span className="font-semibold">{name}</span>
							{label(trigger) && <small className="block">{label(trigger)}</small>}
						</div>
						<button type="button" className="btn btn-secondary" aria-label={name} onClick={() => onPress(kind)}>
							Probar
						</button>
					</div>
				))}
				<p className="nota" role="status">
					{!online
						? 'La pantalla no está conectada: la pulsación solo se prueba aquí, en la vista previa.'
						: press.isSuccess
							? 'Pulsación enviada a la pantalla y a la vista previa.'
							: 'Se prueba en la vista previa y se envía a la pantalla.'}
				</p>
				<Problems lines={api.errorLines(press.error, PRESS_EXPLAIN)} />
			</section>

			{out.length > 0 && (
				<section aria-label="Lo que mandó la plantilla en la vista previa">
					<h3>En la vista previa, la plantilla…</h3>
					<ul className="mt-2 space-y-1">
						{out.map((o) => (
							<li key={o.id} className="flex items-center gap-2 break-words">
								{o.level && <span className={LEVEL_BADGE[o.level]}>{LEVEL_LABEL[o.level]}</span>}
								{o.text}
							</li>
						))}
					</ul>
				</section>
			)}

			<details>
				<summary>Avanzado: mandar un mensaje a mano</summary>
				<div className="mt-3">
					<ManualEvent d={d} />
				</div>
			</details>
		</DisplayPage>
	)
}
