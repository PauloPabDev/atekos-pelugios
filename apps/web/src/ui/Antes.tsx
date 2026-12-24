// Lo que pasó en la pantalla: quién y qué. El historial no guarda los valores, así que no se ofrece volver atrás.
import type { Activity } from '@atekos/shared'
import { ago } from '../labels'

export function Antes({ items }: { items: Activity[] }) {
	if (!items.length) return null
	return (
		<details>
			<summary>Lo que pasó antes</summary>
			<ul className="filas mt-2">
				{items.slice(0, 12).map((a) => (
					<li key={a.id} className="wrap-anywhere">
						{a.who} {a.action}
						{a.detail && ` ${a.detail}`}.<small className="block">{ago(a.at)}</small>
					</li>
				))}
			</ul>
		</details>
	)
}

/** Quién mandó el último dato, y cuándo */
export function lastData(items: Activity[] | undefined) {
	const last = items?.find((a) => a.action === 'cambió datos' || a.action === 'envió el evento')
	return last && `Último dato: ${last.who}, ${ago(last.at)}`
}
