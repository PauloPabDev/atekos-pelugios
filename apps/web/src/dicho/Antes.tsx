// Lo que pasó antes en la pantalla, en frases. El historial guarda quién y qué, no los valores: por eso no se
// dibuja cómo se veía ni se ofrece volver a ponerlo.
import type { Activity } from '@atekos/shared'
import { ago } from '../labels'

export function Antes({ items }: { items: Activity[] }) {
	if (!items.length) return null
	return (
		<section aria-labelledby="antes" className="border-t-[3px] border-fg pt-3">
			<h2 id="antes">Antes</h2>
			<ul className="mt-2 divide-y-2 divide-line">
				{items.slice(0, 12).map((a) => (
					<li key={a.id} className="py-4 wrap-anywhere">
						<p className="text-sm font-semibold">{ago(a.at)}</p>
						<p className="media">
							{a.who} {a.action}
							{a.detail && ` ${a.detail}`}.
						</p>
					</li>
				))}
			</ul>
		</section>
	)
}

/** Quién mandó el último dato, para el pie de la placa */
export function lastSender(items: Activity[] | undefined) {
	const last = items?.find((a) => a.action === 'cambió datos' || a.action === 'envió el evento')
	return last && `Último dato: ${last.who}`
}
