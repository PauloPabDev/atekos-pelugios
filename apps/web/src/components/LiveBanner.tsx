import { useLive } from '../hooks/useLive'

// Si cae el enlace en vivo, la web no puede saber qué pasa con las pantallas: lo dice, sin alarmar
export function LiveBanner() {
	const { status } = useLive()
	if (status !== 'reconnecting') return null
	return (
		<div role="status" className="pointer-events-none fixed inset-x-0 top-16 z-50 flex justify-center px-4 lg:top-3">
			<p className="pointer-events-auto flex items-center gap-2.5 rounded-full border border-warning-line bg-warning-soft px-4 py-2 text-sm font-medium text-warning-fg shadow-md">
				<span className="spinner" aria-hidden="true" />
				Sin conexión con el servidor. Reintentando…
			</p>
		</div>
	)
}
