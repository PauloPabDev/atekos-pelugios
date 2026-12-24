// La pestaña «Más»: lo que no se usa a diario
import { Link } from 'react-router'
import type { D } from './DisplayLayout'
import { DisplayPage } from './DisplayPage'

export function AdvancedTab({ d }: { d: D }) {
	const base = `/displays/${d.deviceId}`
	const items = [
		['/conectar', 'Conectar una IA', 'ChatGPT, Claude u otro agente'],
		[`${base}/automatizar`, 'Mandar datos desde afuera', 'n8n, un programa o un sensor'],
		[`${base}/ajustes`, 'Ajustes de la pantalla', 'Nombre, brillo, giro y reinicio'],
		['/programas', 'Programas', 'Cambios a una hora'],
		['/enlaces', 'Unir dos pantallas', 'Mensajes, latidos y chat'],
		['/cuenta', 'Mi cuenta', 'Tus datos y la visita guiada'],
	] as const
	return (
		<DisplayPage d={d}>
			<h2 className="sr-only">Más</h2>
			<ul aria-label="Más de esta pantalla" className="filas">
				{items.map(([to, title, desc]) => (
					<li key={to} className="fila">
						<div>
							<span className="font-semibold">{title}</span>
							<small className="block">{desc}</small>
						</div>
						<Link to={to} className="btn btn-secondary" aria-label={title}>
							Abrir
						</Link>
					</li>
				))}
			</ul>
		</DisplayPage>
	)
}
