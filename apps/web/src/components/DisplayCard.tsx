import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import type { Display } from '@atekos/shared'
import * as api from '../api'
import { useLiveDisplay } from '../hooks/useLive'
import { useNow } from '../hooks/useNow'
import { ConnectionBadge, agoShort } from './ConnectionBadge'
import { Icon } from './Icon'
import { ScreenThumb, useDisplayDetail } from './ScreenThumb'
import type { LiveAlert } from '../hooks/liveStore'

type Row = Display & { protocol?: 2 }

const LEVEL = { info: 'text-fg-muted', warn: 'text-warning-fg', error: 'text-danger-fg' } as const

// Lo que el historial guarda de una alerta (formato de la SPEC §5.1; se lee con tolerancia)
type Stored = {
	ts?: string
	at?: string
	kind?: string
	name?: string
	code?: string
	level?: string
	msg?: string
	data?: Record<string, unknown>
}
const fromHistory = (e: Stored | undefined, displayId: string): LiveAlert | undefined => {
	if (!e || (e.kind && e.kind !== 'alert')) return undefined
	const at = e.at ?? e.ts
	const level = (e.level ?? e.data?.level) as LiveAlert['level'] | undefined
	return at
		? {
				displayId,
				at,
				code: e.code ?? e.name ?? 'alert',
				level: level === 'warn' || level === 'error' ? level : 'info',
				msg: String(e.msg ?? e.data?.msg ?? e.code ?? e.name ?? 'Aviso'),
			}
		: undefined
}

/** Tarjeta de una pantalla en la lista: miniatura, nombre, estado en vivo, plantilla y última alerta */
export function DisplayCard({ d }: { d: Row }) {
	const live = useLiveDisplay(d.id)
	const detail = useDisplayDetail(d.deviceId)
	const now = useNow(30_000)
	const history = useQuery({
		queryKey: ['display-alerts', d.deviceId],
		queryFn: () => api.listAlerts(d.deviceId),
		enabled: d.protocol === 2,
		staleTime: 60_000,
		retry: false,
	})
	const online = live?.online ?? d.online
	const stored = fromHistory(history.data?.[0] as Stored | undefined, d.id)
	const alert = live?.lastAlert && (!stored || live.lastAlert.at >= stored.at) ? live.lastAlert : stored
	const templateId = live?.templateId ?? d.activeTemplateId
	const desc = (detail.data?.template as { ui?: { desc?: string } } | undefined)?.ui?.desc

	return (
		<li className="card group relative flex flex-col gap-3 p-3 transition-colors focus-within:border-brand hover:border-line-strong">
			<ScreenThumb hardwareId={d.deviceId} name={d.name} dim={!online} />
			<div className="flex flex-col items-start gap-2">
				<h2 className="min-w-0 text-lg leading-snug wrap-break-word">
					<Link
						to={`/displays/${d.deviceId}`}
						className="rounded-sm outline-offset-4 after:absolute after:inset-0 after:rounded-lg"
					>
						{d.name}
					</Link>
				</h2>
				<ConnectionBadge displayId={d.id} online={d.online} lastSeenAt={d.lastSeenAt} />
			</div>
			<div className="min-w-0 space-y-1 text-sm">
				<p className="text-fg-muted">
					<span className="sr-only">Plantilla: </span>
					<span className="font-medium text-fg wrap-anywhere">{templateId}</span>
					{d.protocol !== 2 && <span className="badge ml-2">1.x</span>}
				</p>
				{desc && <p className="line-clamp-2 text-fg-muted">{desc}</p>}
				{alert && (
					<p className={`flex items-start gap-1.5 ${LEVEL[alert.level]}`}>
						<Icon name="alert" size={16} />
						<span className="min-w-0 break-words">
							<span className="sr-only">Última alerta: </span>
							{alert.msg} <span className="text-fg-subtle">· {agoShort(alert.at, now)}</span>
						</span>
					</p>
				)}
			</div>
		</li>
	)
}
