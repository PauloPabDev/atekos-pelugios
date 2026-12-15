import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ServerVars } from '@atekos/shared/v2'
import * as api from '../api'
import { Thumb } from '../pages/community/common'
import { useAssetData } from '../pages/display/EnginePreview'
import { DisplayPreview } from './DisplayPreview'
import { Icon } from './Icon'

// Misma clave que el detalle de la pantalla: comparten caché; el flujo en vivo la invalida cuando cambia la plantilla o los datos
export const useDisplayDetail = (hardwareId: string) =>
	useQuery({ queryKey: ['display', hardwareId], queryFn: () => api.getDisplay(hardwareId), staleTime: 15_000 })

const Blank = ({ label }: { label: string }) => (
	<span
		role="img"
		aria-label={label}
		className="grid aspect-320/184 place-items-center rounded-md bg-zinc-900 text-zinc-600"
	>
		<Icon name="screen" size={28} />
	</span>
)

function V2Thumb({ d, name }: { d: api.DisplayDetailV2; name: string }) {
	const { loaded } = useAssetData(d.deviceId, d.assets)
	const vars = useMemo(() => ({ ...d.vars, ...d.constants }) as ServerVars, [d.vars, d.constants])
	return <Thumb template={d.template} assets={loaded} vars={vars} label={`Lo que muestra ${name}`} />
}

/** Miniatura de lo que muestra la pantalla (se carga sola desde su identificador md-…) */
export function ScreenThumb({ hardwareId, name, dim = false }: { hardwareId: string; name: string; dim?: boolean }) {
	const detail = useDisplayDetail(hardwareId)
	const d = detail.data
	return (
		<div className={dim ? 'opacity-70 transition-opacity' : 'transition-opacity'}>
			{!d ? (
				<Blank label={`Cargando ${name}`} />
			) : (d as { protocol?: number }).protocol === 2 ? (
				<V2Thumb d={d as unknown as api.DisplayDetailV2} name={name} />
			) : (
				<span className="grid place-items-center overflow-hidden rounded-md bg-zinc-900 p-1.5 [&_svg]:h-auto [&_svg]:max-h-40 [&_svg]:w-auto [&_svg]:max-w-full">
					<DisplayPreview template={d.template} values={d.values} mini />
				</span>
			)}
		</div>
	)
}
