import { Link } from 'react-router'
import { Icon, type IconName } from '../../components/Icon'
import type { D } from './DisplayLayout'

// «Avanzado»: lo que no hace falta para el día a día, a un clic
const ITEMS: { to: string; icon: IconName; title: string; desc: string }[] = [
	{ to: 'plantillas', icon: 'cube', title: 'Editor de escenas', desc: 'Diseña una escena con capas o en JSON.' },
	{ to: 'acciones', icon: 'bolt', title: 'Acciones', desc: 'Lleva lo que pasa en la pantalla a una URL (webhooks).' },
	{ to: 'actividad', icon: 'alert', title: 'Actividad', desc: 'Eventos, avisos y conexiones de la placa.' },
	{ to: 'automatizar', icon: 'key', title: 'Automatizar', desc: 'Manda datos desde n8n, un script u otra IA.' },
]

export function AdvancedTab({ d }: { d: D }) {
	const base = `/displays/${d.deviceId}`
	return (
		<ul aria-label="Más de esta pantalla" className="grid gap-3 sm:grid-cols-2">
			{ITEMS.map((i) => (
				<li key={i.to}>
					<Link to={`${base}/${i.to}`} className="card flex items-start gap-3 p-4 hover:bg-subtle">
						<Icon name={i.icon} size={20} />
						<span className="min-w-0 flex-1">
							<span className="block font-medium">{i.title}</span>
							<span className="block text-sm text-fg-muted">{i.desc}</span>
						</span>
						<Icon name="chevron" size={16} />
					</Link>
				</li>
			))}
		</ul>
	)
}
