import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import * as api from '../api'
import { ConnectionBadge, lastSeen } from '../components/ConnectionBadge'
import { DisplayCard } from '../components/DisplayCard'
import { EmptyArt } from '../components/Illustrations'
import { Icon } from '../components/Icon'
import { Problems } from '../components/Problems'
import { Loading, PageHeader } from '../components/ui'
import { useLive } from '../hooks/useLive'
import { useTitle } from '../hooks/useTitle'
import { ScreenTabs } from './sharing/common'

// Lo usan las pestañas de una pantalla (Web B): el badge de siempre, ahora con el estado de conexión de verdad
export { lastSeen }
export const Online = ({ online }: { online: boolean }) => <ConnectionBadge online={online} compact />

export function Displays() {
	useTitle('Pantallas')
	const { find, status, ready } = useLive()
	// Sin polling: el flujo en vivo avisa de lo que cambia (altas, bajas, conexiones)
	const displays = useQuery({ queryKey: ['displays'], queryFn: api.listDisplays })
	const list = displays.data
	const count = list?.length ?? 0
	// El recuento solo se afirma con datos frescos: sin ellos, el de la API (recién cargado) o nada si el enlace cayó
	const online = list?.filter((d) => (ready ? (find(d.id)?.online ?? d.online) : d.online)).length ?? 0

	return (
		<>
			<div className="mb-5">
				<ScreenTabs />
			</div>
			<PageHeader
				title="Pantallas"
				description={count > 0 && (status === 'reconnecting' ? `${count} en total` : `${online} de ${count} en línea`)}
				actions={
					count > 0 && (
						<Link to="/anadir" className="btn btn-primary">
							<Icon name="plus" size={16} />
							Añadir pantalla
						</Link>
					)
				}
			/>
			{displays.isPending && <Loading />}
			<Problems lines={api.errorLines(displays.error)} />
			{count === 0 && list && <Welcome />}
			{/* Siempre montada: la lista no cambia de nodo al llegar la primera pantalla */}
			<ul aria-label="Pantallas" className="grid gap-4 empty:hidden sm:grid-cols-2 xl:grid-cols-3">
				{list?.map((d) => (
					<DisplayCard key={d.id} d={d} />
				))}
			</ul>
		</>
	)
}

// Sin pantallas: invitar, no pedir un formulario
function Welcome() {
	return (
		<section className="card flex flex-col items-center px-6 py-10 text-center" aria-labelledby="vacio">
			<EmptyArt />
			<h2 id="vacio" className="mt-4 text-xl">
				Enciende tu pantalla y escanea el QR que muestra
			</h2>
			<p className="mt-2 max-w-md text-fg-muted">
				Al encenderla por primera vez, la pantalla te va guiando con códigos QR. El último te trae aquí y queda
				vinculada a tu cuenta. Tarda un minuto.
			</p>
			<Link to="/anadir" className="btn btn-primary mt-6">
				<Icon name="plus" size={16} />
				Añadir pantalla
			</Link>
		</section>
	)
}
