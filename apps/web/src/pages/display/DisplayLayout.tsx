import { useQuery } from '@tanstack/react-query'
import { Outlet, useLocation, useMatch, useOutletContext, useParams } from 'react-router'
import type { DisplayDetail } from '@atekos/shared'
import * as api from '../../api'
import { EntityHeader } from '../../components/EntityHeader'
import { Problems } from '../../components/Problems'
import { SectionTabs } from '../../components/SectionTabs'
import { Loading } from '../../components/ui'
import { hasDraft } from '../../hooks/useDraft'
import { useTitle } from '../../hooks/useTitle'
import { People, SharedBadge } from '../sharing/People'
import { lastSeen, Online } from '../Displays'
import { ControlV2 } from './studio/Control'
import { EditorPage } from './studio/Editor'
import { HelpV2, HistoryV2, LiveV2 } from './studio/Views'
import { ActivityV2, DataV2 } from './v2'

export type DisplayContext = { display: DisplayDetail }
// Lo que el layout comparte con cada pestaña: la pantalla ya cargada y al día por polling
export const useDisplay = () => useOutletContext<DisplayContext>()

const TABS = [
	['', 'En vivo'],
	['datos', 'Datos'],
	['plantillas', 'Plantillas'],
	['programas', 'Programas'],
	['actividad', 'Actividad'],
	['ajustes', 'Ajustes'],
] as const

// MetaDisplay 2: su propio espacio de trabajo. Programas y Ajustes son las mismas
const TABS_V2 = [
	['', 'En vivo'],
	['control', 'Control'],
	['plantillas', 'Editor'],
	['historial', 'Historial'],
	['datos', 'Datos'],
	['programas', 'Programas'],
	['personas', 'Personas'],
	['actividad', 'Actividad'],
	['ajustes', 'Ajustes'],
	['ayuda', 'Ayuda'],
] as const
const V2 = {
	'': LiveV2,
	control: ControlV2,
	plantillas: EditorPage,
	historial: HistoryV2,
	datos: DataV2,
	actividad: ActivityV2,
	ayuda: HelpV2,
	personas: People,
}

export function DisplayLayout() {
	const { deviceId = '' } = useParams()
	const display = useQuery({
		queryKey: ['display', deviceId],
		queryFn: () => api.getDisplay(deviceId),
		refetchInterval: 3000,
	})
	const tab = useLocation().pathname.split('/')[3] ?? ''
	// El editor tiene su propia vista previa y barra de guardar sticky: la cabecera no se les pone encima
	const editing = !!useMatch('/displays/:deviceId/plantillas/:templateId')
	const tabs: readonly (readonly [string, string])[] =
		(display.data as { protocol?: number } | undefined)?.protocol === 2 ? TABS_V2 : TABS
	useTitle(tabs.find(([to]) => to === tab)?.[1], display.data?.name)

	const back = { back: '/displays', backLabel: 'Volver a mis pantallas', icon: 'screen' } as const
	// Con datos ya cargados, un fallo del polling no desmonta las pestañas (perderían los borradores)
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
	const v2 = (d as { protocol?: number }).protocol === 2
	const Own = v2 ? V2[tab as keyof typeof V2] : undefined

	return (
		<>
			<EntityHeader
				{...back}
				tone={d.online ? 'success' : 'neutral'}
				title={d.name}
				status={d.online ? `Muestra «${d.template.id}»` : `Desconectada, ${lastSeen(d.lastSeenAt)}`}
				control={
					<>
						{!v2 && (
							<span className="badge">
								{/* En el móvil, entera, dejaba el nombre de la pantalla en «Vie…» */}
								1.x<span className="max-sm:sr-only">&nbsp;(histórico)</span>
							</span>
						)}
						{v2 && <SharedBadge deviceId={deviceId} />}
						<Online online={d.online} />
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
			<div className="mt-6 space-y-6">
				<Problems lines={api.errorLines(display.error)} />
				{/* key: al pasar a otra pantalla, las pestañas se montan de cero (sin borradores de la anterior) */}
				<div key={deviceId}>
					{Own ? (
						<Own d={d as unknown as api.DisplayDetailV2} />
					) : (
						<Outlet context={{ display: d } satisfies DisplayContext} />
					)}
				</div>
			</div>
		</>
	)
}
