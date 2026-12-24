import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import type { D } from './DisplayLayout'

// La lista grande de Ajustes: lo que tiene su propia página
const ITEMS: { to: string; title: string; desc: string }[] = [
	{ to: 'programas', title: 'Programar por horas', desc: 'Cambia de plantilla o de datos a ciertas horas y días.' },
	{ to: 'actividad', title: 'Avisos', desc: 'Eventos, avisos y conexiones de la placa.' },
	{ to: 'automatizar', title: 'Mandarle datos', desc: 'Desde n8n, un script u otra IA.' },
	{ to: 'acciones', title: 'Avisar a otro sitio', desc: 'Lleva lo que pasa en la pantalla a una URL.' },
	{ to: 'plantillas', title: 'Editor de plantillas', desc: 'Diseña una con capas o en JSON.' },
]

export function AdvancedTab({ d }: { d: D }) {
	const base = `/displays/${d.deviceId}`
	return (
		<ul aria-label="Más de esta pantalla">
			{ITEMS.map((i) => (
				<li key={i.to} className="card">
					<Link to={`${base}/${i.to}`} className="opc">
						<span>
							<b>{i.title}</b>
							<small>{i.desc}</small>
						</span>
						<Icon name="chevron" size={20} />
					</Link>
				</li>
			))}
		</ul>
	)
}
