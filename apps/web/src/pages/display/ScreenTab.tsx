import { useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Send, ServerVars, TemplateAlert } from '@atekos/shared/v2'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { useLiveDisplay } from '../../hooks/useLive'
import { LiveData, preview, templateDocs } from '../screen/LiveData'
import { ScreenPage } from '../screen/ScreenPage'
import { useAutoSend } from '../screen/useAutoSend'
import { LEVEL_BADGE, LEVEL_LABEL } from './alerts'
import { pressButton } from './client'
import { EXPLAIN } from './common'
import { varsExample } from './copy'
import type { D } from './DisplayLayout'
import { EnginePreview, type PreviewApi } from './EnginePreview'
import { ManualEvent } from './ManualEvent'

const PRESS_EXPLAIN: Record<string, string> = {
	offline: 'La pantalla no está conectada: la pulsación solo se ha probado en la vista previa de tu navegador.',
	unsupported_by_device:
		'Esta pantalla necesita el firmware 2.4 para recibir pulsaciones desde aquí. La vista previa sí la ha recibido.',
	too_many_requests: 'Demasiadas pulsaciones seguidas: espera un momento.',
}

type Out = { id: number; text: string; level?: TemplateAlert['level'] }

export function ScreenTab({ d }: { d: D }) {
	const sim = useRef<PreviewApi>(null)
	const live = useLiveDisplay(d.deviceId)
	const online = live?.online ?? d.online
	const docs = useMemo(() => templateDocs(d.template), [d.template])
	const qc = useQueryClient()
	const refresh = () => qc.invalidateQueries({ queryKey: ['display', d.deviceId] })
	const auto = useAutoSend({
		online,
		send: (v) => api.patchVars(d.deviceId, v),
		state: () => api.getDisplayState(d.deviceId, true),
		refresh,
	})
	const event = useMutation({
		mutationFn: (e: { name: string; v?: Record<string, unknown> }) => api.sendEvent(d.deviceId, e),
		onSuccess: refresh,
	})
	const [out, setOut] = useState<Out[]>([])
	const next = useRef(0)
	// La vista previa corre la plantilla con los datos de la pantalla y lo que se está escribiendo
	const vars = useMemo(
		() => ({ ...d.vars, ...preview(docs, auto.drafts), ...d.constants }) as ServerVars,
		[d.vars, d.constants, docs, auto.drafts],
	)

	const press = useMutation({
		mutationFn: (kind: 'short' | 'long') => pressButton(d.deviceId, kind),
	})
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
		<ScreenPage
			screen={
				<div className="relative">
					<div className={online ? undefined : 'opacity-60 grayscale'}>
						<EnginePreview
							deviceId={d.deviceId}
							template={d.template}
							vars={vars}
							assets={d.assets}
							zoom={2}
							sim={sim}
							onOutput={onOutput}
						/>
					</div>
					{!online && (
						<span className="badge absolute top-3 left-1/2 -translate-x-1/2 shadow-sm">
							<span className="dot" aria-hidden="true" />
							Sin conexión
						</span>
					)}
				</div>
			}
			data={
				<>
					<LiveData
						docs={docs}
						vars={d.vars}
						online={online}
						auto={auto}
						onEvent={(e) => event.mutate(e)}
						example={(v) => varsExample(d.deviceId, v)}
					/>
					<div className="px-4 pb-4 empty:hidden sm:px-5">
						<p role="status" className="text-sm font-medium text-success-fg empty:hidden">
							{event.isSuccess && '✓ Evento enviado'}
						</p>
						<Problems lines={api.errorLines(event.error, EXPLAIN)} />
					</div>
				</>
			}
			controls={
				<>
					<div className="card p-4">
						<h3 className="text-sm font-medium text-fg">Botón de la pantalla</h3>
						<div className="mt-3 grid grid-cols-2 gap-2">
							<button type="button" className="btn btn-secondary" onClick={() => onPress('short')}>
								Pulsación corta
							</button>
							<button type="button" className="btn btn-secondary" onClick={() => onPress('long')}>
								Pulsación larga
							</button>
						</div>
						<ul className="mt-2 space-y-0.5 text-xs text-fg-muted empty:hidden">
							{(['btn0.short', 'btn0.long'] as const).map(
								(t) =>
									label(t) && (
										<li key={t}>
											{t.endsWith('short') ? 'Corta' : 'Larga'}: {label(t)}
										</li>
									),
							)}
						</ul>
						<p className="mt-2 text-xs text-fg-muted" role="status">
							{!online
								? 'La pantalla no está conectada: puedes probar la pulsación aquí, en la vista previa, pero no le llega a ella.'
								: press.isSuccess
									? 'Pulsación enviada a la pantalla y a la vista previa.'
									: 'Se prueba en la vista previa y se envía a la pantalla.'}
						</p>
						<div className="mt-2">
							<Problems lines={api.errorLines(press.error, PRESS_EXPLAIN)} />
						</div>
					</div>

					{out.length > 0 && (
						<div className="card p-4" aria-label="Lo que mandó la escena en la vista previa">
							<h3 className="text-sm font-medium text-fg">En la vista previa, la escena…</h3>
							<ul className="mt-2 space-y-1 text-sm">
								{out.map((o) => (
									<li key={o.id} className="flex items-center gap-2 break-words">
										{o.level && <span className={LEVEL_BADGE[o.level]}>{LEVEL_LABEL[o.level]}</span>}
										{o.text}
									</li>
								))}
							</ul>
						</div>
					)}
				</>
			}
			extra={
				<details>
					<summary className="cursor-pointer text-sm font-medium text-fg">Avanzado: mandar un mensaje a mano</summary>
					<div className="mt-3">
						<ManualEvent d={d} />
					</div>
				</details>
			}
		/>
	)
}
