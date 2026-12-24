// El marco de una pantalla 2.x propia: su vista en vivo arriba y, debajo de las pestañas, lo de cada una
import { useMemo, type ReactNode, type Ref } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Send, ServerVars, TemplateAlert } from '@atekos/shared/v2'
import * as api from '../../api'
import { useLiveDisplay } from '../../hooks/useLive'
import { PaginaPantalla, screenTabs } from '../../ui/Pantalla'
import type { D } from './DisplayLayout'
import { EnginePreview, type PreviewApi } from './EnginePreview'

export function useOnline(d: D) {
	return useLiveDisplay(d.deviceId)?.online ?? d.online
}

export function useMembers(deviceId: string) {
	return useQuery({ queryKey: ['members', deviceId], queryFn: () => api.getMembers(deviceId) })
}

export function DisplayPage({
	d,
	draft,
	sim,
	onOutput,
	children,
}: {
	d: D
	/** lo que se está escribiendo: la vista previa lo enseña ya */
	draft?: Record<string, unknown>
	sim?: Ref<PreviewApi>
	onOutput?: (o: { sends: Send[]; alerts: TemplateAlert[] }) => void
	children: ReactNode
}) {
	const online = useOnline(d)
	const members = useMembers(d.deviceId)
	const n = members.data?.members.length ?? 0
	const vars = useMemo(() => ({ ...d.vars, ...draft, ...d.constants }) as ServerVars, [d.vars, d.constants, draft])

	return (
		<PaginaPantalla
			name={d.name}
			online={online}
			note={n > 0 && <span>{members.data?.paused ? 'Acceso en pausa' : `Compartida con ${n}`}</span>}
			preview={
				<EnginePreview
					deviceId={d.deviceId}
					template={d.template}
					vars={vars}
					assets={d.assets}
					{...(sim && { sim })}
					{...(onOutput && { onOutput })}
				/>
			}
			tabs={[
				...screenTabs(`/displays/${d.deviceId}`),
				{ to: `/displays/${d.deviceId}/mas`, label: 'Más', icon: 'mas' },
			]}
		>
			{children}
		</PaginaPantalla>
	)
}
