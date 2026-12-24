import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Navigate, Outlet, useLocation, useMatch, useOutletContext, useParams } from 'react-router'
import type { DisplayDetail } from '@atekos/shared'
import * as api from '../../api'
import { agoShort, ConnectionBadge, lastSeen } from '../../components/ConnectionBadge'
import { EntityHeader } from '../../components/EntityHeader'
import { Problems } from '../../components/Problems'
import { SectionTabs } from '../../components/SectionTabs'
import { Loading } from '../../components/ui'
import { hasDraft } from '../../hooks/useDraft'
import { useLiveDisplay } from '../../hooks/useLive'
import { useNow } from '../../hooks/useNow'
import { useTitle } from '../../hooks/useTitle'
import { SharedBadge } from '../sharing/People'
import { ActionsTab } from './ActionsTab'
import { ActivityTab } from './ActivityTab'
import { AdvancedTab } from './AdvancedTab'
import { AutomateTab } from './AutomateTab'
import type { DetailExtras } from './client'
import { ScreenTab } from './ScreenTab'
import { SettingsTab } from './SettingsTab'
import { ShareTab } from './ShareTab'
import { EditorPage } from './studio/Editor'
import { TemplateTab } from './TemplateTab'

export type DisplayContext = { display: DisplayDetail }
// Lo que el layout comparte con cada pestaña de una pantalla 1.x (las 2.x reciben `d` directamente)
export const useDisplay = () => useOutletContext<DisplayContext>()

/** El detalle de una pantalla 2.x con lo que añade la 2.4 */
export type D = Omit<api.DisplayDetailV2, 'assets'> & DetailExtras

// Las pantallas 1.x (histórico): solo lo mínimo
const TABS_V1 = [
	['', 'En vivo'],
	['datos', 'Datos'],
	['plantillas', 'Plantillas'],
	['programas', 'Programas'],
	['actividad', 'Actividad'],
	['ajustes', 'Ajustes'],
] as const

// MetaDisplay 2: lo que un cliente necesita, en este orden (lo demás vive en «Avanzado»)
const TABS_V2 = [
	['', 'Pantalla'],
	['escena', 'Plantillas'],
	['compartir', 'Compartir'],
	['automatizar', 'Automatizar'],
	['avanzado', 'Avanzado'],
] as const
const V2 = {
	'': ScreenTab,
	escena: TemplateTab,
	compartir: ShareTab,
	automatizar: AutomateTab,
	avanzado: AdvancedTab,
	acciones: ActionsTab,
	actividad: ActivityTab,
	ajustes: SettingsTab,
}
// Lo que cuelga de «Ajustes»: la barra lo marca y hay vuelta atrás
const UNDER_ADVANCED = new Set(['acciones', 'actividad', 'automatizar', 'avanzado', 'plantillas'])
// Las rutas de antes llevan a su sitio nuevo
const MOVED: Record<string, string> = {
	control: '',
	datos: '',
	ayuda: '',
	plantilla: 'escena',
	historial: 'escena',
	personas: 'compartir',
}

// La señal en palabras y en barras (la placa da dBm: –50 es muy buena, –80 floja)
function signal(rssi: number) {
	const bars = rssi >= -60 ? 4 : rssi >= -70 ? 3 : rssi >= -80 ? 2 : 1
	return { bars, label: ['', 'débil', 'regular', 'buena', 'muy buena'][bars]! }
}

function Signal({ rssi }: { rssi: number }) {
	const { bars, label } = signal(rssi)
	return (
		<span className="inline-flex items-center gap-1.5" title={`${rssi} dBm`}>
			<span role="img" aria-label={`Señal WiFi ${label}`} className="inline-flex items-end gap-0.5">
				{[1, 2, 3, 4].map((n) => (
					<span
						key={n}
						style={{ height: 4 + n * 3 }}
						className={`w-1 rounded-sm ${n <= bars ? (bars === 1 ? 'bg-amber-500' : 'bg-success') : 'bg-line-strong'}`}
					/>
				))}
			</span>
			Señal {label}
		</span>
	)
}

// Plantilla activa, nombre editable y lo que la placa cuenta de sí misma (señal, firmware, desde cuándo está conectada)
function Summary({ d }: { d: D }) {
	const live = useLiveDisplay(d.deviceId)
	const qc = useQueryClient()
	const now = useNow(30_000)
	const [renaming, setRenaming] = useState(false)
	const rename = useMutation({
		mutationFn: (name: string) => api.patchDisplay(d.deviceId, { name }),
		onSuccess: async () => {
			await Promise.all([
				qc.invalidateQueries({ queryKey: ['display', d.deviceId] }),
				qc.invalidateQueries({ queryKey: ['displays'] }),
			])
			setRenaming(false)
		},
	})
	const online = live?.online ?? d.online
	const rssi = live?.info?.rssi ?? live?.rssi
	const fw = live?.fw ?? d.info?.fw
	const since = online ? live?.connectedSince : undefined
	const ui = d.template.ui
	const short = d.docs?.short ?? ui?.desc

	return (
		<div className="mt-4 space-y-2">
			{renaming ? (
				<form
					className="flex flex-wrap items-end gap-2"
					onSubmit={(e) => {
						e.preventDefault()
						rename.mutate(String(new FormData(e.currentTarget).get('name')).trim())
					}}
				>
					<label className="field min-w-0 flex-1 basis-56">
						Nombre de la pantalla
						<input name="name" required maxLength={80} defaultValue={d.name} autoFocus />
					</label>
					<button className="btn btn-primary" disabled={rename.isPending}>
						Guardar nombre
					</button>
					<button type="button" className="btn btn-ghost" onClick={() => setRenaming(false)}>
						Cancelar
					</button>
				</form>
			) : (
				<div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-fg-muted">
					<p className="min-w-0">
						Plantilla activa: <strong className="font-medium text-fg">{ui?.title ?? d.template.id}</strong>
						{short && <> · {short}</>}
					</p>
					{online && rssi !== undefined && <Signal rssi={rssi} />}
					{fw && <span>Firmware {fw}</span>}
					{since && <span>Conectada {agoShort(since, now).replace('hace', 'desde hace')}</span>}
					<button type="button" className="link" onClick={() => setRenaming(true)}>
						Cambiar nombre
					</button>
				</div>
			)}
			<Problems lines={api.errorLines(rename.error)} />
		</div>
	)
}

export function DisplayLayout() {
	const { deviceId = '' } = useParams()
	// Sin sondeo: el flujo en vivo (SSE) invalida ['display', id] cuando cambian la plantilla, los datos o la conexión
	const display = useQuery({
		queryKey: ['display', deviceId],
		queryFn: () => api.getDisplay(deviceId),
		staleTime: 15_000,
	})
	const tab = useLocation().pathname.split('/')[3] ?? ''
	// El editor tiene su propia vista previa y barra de guardar sticky: la cabecera no se les pone encima
	const editing = !!useMatch('/displays/:deviceId/plantillas/:templateId')
	const v2 = (display.data as { protocol?: number } | undefined)?.protocol === 2
	const tabs: readonly (readonly [string, string])[] = v2 ? TABS_V2 : TABS_V1
	const under = v2 && UNDER_ADVANCED.has(tab)
	useTitle(tab === 'ajustes' && v2 ? 'Ajustes' : tabs.find(([to]) => to === tab)?.[1], display.data?.name)

	const back = { back: '/displays', backLabel: 'Volver a mis pantallas', icon: 'screen' } as const
	// Con datos ya cargados, un fallo al recargar no desmonta las pestañas (perderían los borradores)
	if (!display.data) {
		if (display.isPending) return <Loading />
		return (
			<>
				<EntityHeader {...back} title="Pantalla" sticky={false} />
				<div className="mt-4">
					<Problems
						lines={
							display.error instanceof api.HttpError && display.error.status === 404
								? ['Esta pantalla no existe.']
								: api.errorLines(display.error)
						}
					/>
				</div>
			</>
		)
	}
	const d = display.data
	const base = `/displays/${deviceId}`
	if (v2 && Object.hasOwn(MOVED, tab)) return <Navigate to={`${base}/${MOVED[tab]}`.replace(/\/$/, '')} replace />
	const d2 = d as unknown as D
	const Own = v2 ? V2[tab as keyof typeof V2] : undefined

	return (
		<>
			{v2 ? (
				// El nombre y cómo está; lo demás se recorre con la barra de palabras
				<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
					<h1 className="mr-auto min-w-0 text-lg wrap-anywhere">{d.name}</h1>
					<SharedBadge deviceId={deviceId} />
					<ConnectionBadge displayId={deviceId} online={d.online} lastSeenAt={d.lastSeenAt} />
				</div>
			) : (
				<EntityHeader
					{...back}
					tone={d.online ? 'success' : 'neutral'}
					title={d.name}
					status={d.online ? `Muestra «${d.template.id}»` : `Desconectada, ${lastSeen(d.lastSeenAt)}`}
					control={
						<>
							<span className="badge">
								{/* En el móvil, entera, dejaba el nombre de la pantalla en «Vie…» */}
								1.x<span className="max-sm:sr-only">&nbsp;(histórico)</span>
							</span>
							<ConnectionBadge displayId={deviceId} online={d.online} lastSeenAt={d.lastSeenAt} />
						</>
					}
					sticky={!editing}
				>
					<SectionTabs
						label={`Secciones de «${d.name}»`}
						tabs={tabs.map(([to, label]) =>
							to ? { to: `${base}/${to}`, label, dirty: hasDraft(`${base}/${to}`) } : { to: base, label, end: true },
						)}
					/>
				</EntityHeader>
			)}
			{v2 && tab === 'ajustes' && <Summary d={d2} />}
			<div className="mt-4 space-y-6">
				{/* key: al pasar a otra pantalla, las pestañas se montan de cero (sin borradores de la anterior) */}
				<div key={deviceId}>
					{Own ? (
						<>
							{under && tab !== 'ajustes' && (
								<Link to={`${base}/ajustes`} className="link mb-4 inline-flex min-h-11 items-center">
									← Ajustes
								</Link>
							)}
							<Own d={d2} />
						</>
					) : v2 && tab === 'plantillas' ? (
						<>
							<Link to={`${base}/escena`} className="link mb-4 inline-block">
								← Volver a la plantilla (salir del editor)
							</Link>
							<EditorPage d={d2} />
						</>
					) : (
						<Outlet context={{ display: d } satisfies DisplayContext} />
					)}
				</div>
			</div>
		</>
	)
}
