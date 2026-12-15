import { useNow } from '../hooks/useNow'
import { useLive, useLiveDisplay } from '../hooks/useLive'
import { ago, fullDate } from '../labels'

// «hace 3 min»: corto para una insignia (labels.ago da «hace 3 minutos», que en un móvil estrecho desborda)
export function agoShort(ts: string, now = Date.now()) {
	const s = Math.max(0, Math.round((now - Date.parse(ts)) / 1000))
	if (s < 60) return 'hace un momento'
	const m = Math.floor(s / 60)
	if (m < 60) return `hace ${m} min`
	const h = Math.floor(m / 60)
	if (h < 24) return `hace ${h} h`
	return `hace ${Math.floor(h / 24)} d`
}

// «Sin conexión» dice poco; cuándo se la vio por última vez, sí
export function lastSeen(ts: string | null, now?: number) {
	if (!ts) return 'nunca se ha conectado'
	const when = ago(ts, now)
	return `última conexión ${when === 'ahora' ? 'hace un momento' : when}`
}

/**
 * Estado de conexión de una pantalla: «En línea» · «Sin conexión · hace 3 min» · «Reconectando…».
 * - Dale `online`/`lastSeenAt` (de la API) o `displayId` (id o md-…) para que lo lea del flujo en vivo, que manda sobre la API.
 * - Si el enlace con el servidor se cayó, no puede saberse nada de la pantalla: dice «Reconectando…», nunca «En línea».
 * - `since` se actualiza solo cada 15 s.
 */
export function ConnectionBadge({
	displayId,
	online,
	lastSeenAt,
	compact = false,
}: {
	displayId?: string
	online?: boolean
	lastSeenAt?: string | null
	/** sin «hace 3 min» (una fila estrecha) */
	compact?: boolean
}) {
	const live = useLiveDisplay(displayId)
	const { status, ready } = useLive()
	const now = useNow(15_000)
	// Lo del flujo solo vale con snapshot fresco; si no, lo que dé la API (que acaba de cargarse)
	const fromLive = !!live && ready
	const isOnline = fromLive ? live.online : !!online
	const seen = fromLive ? live.lastSeenAt : (lastSeenAt ?? live?.lastSeenAt ?? null)

	if (status === 'reconnecting')
		return (
			<span className="badge badge-warning" data-state="reconnecting">
				<span className="dot bg-amber-500 motion-safe:animate-pulse" aria-hidden="true" />
				Reconectando…
			</span>
		)
	return (
		<span
			className={isOnline ? 'badge badge-success' : 'badge'}
			data-state={isOnline ? 'online' : 'offline'}
			title={!isOnline && seen ? `Visto por última vez: ${fullDate(seen)}` : undefined}
		>
			<span className={isOnline ? 'dot dot-live' : 'dot'} aria-hidden="true" />
			{isOnline ? 'En línea' : 'Sin conexión'}
			{!isOnline && !compact && seen && <span className="font-normal">· {agoShort(seen, now)}</span>}
		</span>
	)
}
