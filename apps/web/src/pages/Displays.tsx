// Todas las pantallas dichas en una frase: «Tengo Mostrador, Sala y La nueva», cada una con su miniatura. Con más de
// seis, lista. Aquí salen también las que me comparten y la cuenta.
import { Fragment, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import type { ServerVars } from '@atekos/shared/v2'
import * as api from '../api'
import { ConnectionBadge, lastSeen } from '../components/ConnectionBadge'
import { Icon } from '../components/Icon'
import { EmptyArt } from '../components/Illustrations'
import { Problems } from '../components/Problems'
import { ScreenThumb } from '../components/ScreenThumb'
import { Loading } from '../components/ui'
import { useLive } from '../hooks/useLive'
import { useTitle } from '../hooks/useTitle'
import { Thumb } from './community/common'

// Lo usan las pestañas de una pantalla 1.x: el badge de siempre, con el estado de conexión de verdad
export { lastSeen }
export const Online = ({ online }: { online: boolean }) => <ConnectionBadge online={online} compact />

// Cuántas caben dichas de corrido
const IN_PHRASE = 6

type Item = { key: string; to: string; name: string; note?: string | undefined; mini: ReactNode }

export function Displays() {
	useTitle('Pantallas')
	const { find, ready } = useLive()
	// Sin polling: el flujo en vivo avisa de lo que cambia (altas, bajas, conexiones)
	const displays = useQuery({ queryKey: ['displays'], queryFn: api.listDisplays })
	const shared = useQuery({ queryKey: ['shared'], queryFn: api.listShared, retry: false })
	const invitations = shared.data?.invitations.length ?? 0

	const own: Item[] = (displays.data ?? []).map((d) => {
		const live = find(d.id)
		const online = ready ? (live?.online ?? d.online) : d.online
		const alert = live?.lastAlert?.msg
		return {
			key: d.id,
			to: `/displays/${d.deviceId}`,
			name: d.name,
			note: [!online && 'sin conexión', alert].filter(Boolean).join(', ') || undefined,
			mini: <ScreenThumb hardwareId={d.deviceId} name={d.name} dim={!online} />,
		}
	})
	const theirs: Item[] = (shared.data?.displays ?? []).map((d) => ({
		key: d.id,
		to: `/compartidas/${d.id}`,
		name: d.name,
		note: d.paused ? `de ${d.owner}, acceso en pausa` : `de ${d.owner}`,
		mini: <SharedThumb id={d.id} name={d.name} />,
	}))
	const items = [...own, ...theirs]

	return (
		<div className="space-y-8">
			<h1 className="sr-only">Pantallas</h1>
			{displays.isPending && <Loading />}
			<Problems lines={api.errorLines(displays.error)} />
			{invitations > 0 && (
				<p className="media">
					<Link to="/compartidas" className="underline decoration-4 underline-offset-8">
						{invitations === 1 ? 'Tienes una invitación' : `Tienes ${invitations} invitaciones`}
					</Link>
					.
				</p>
			)}
			{displays.data && items.length === 0 && <Welcome />}
			{items.length > IN_PHRASE ? (
				<ul aria-label="Pantallas" className="divide-y-2 divide-line">
					{items.map((i) => (
						<li key={i.key}>
							<Link to={i.to} className="opc">
								<span className="min-w-0">
									<b>{i.name}</b>
									<small>{i.note}</small>
								</span>
								<span aria-hidden="true" className="opc-mini">
									{i.mini}
								</span>
							</Link>
						</li>
					))}
				</ul>
			) : (
				items.length > 0 && (
					<p className="frase">
						Tengo{' '}
						{items.map((i, n) => (
							<Fragment key={i.key}>
								{n > 0 && (n === items.length - 1 ? ' y ' : ', ')}
								<Link to={i.to} className="mia">
									<span aria-hidden="true" className="mia-mini">
										{i.mini}
									</span>
									<span>{i.name}</span>
								</Link>
								{i.note && <span className="text-[0.6em] font-semibold"> ({i.note})</span>}
							</Fragment>
						))}
						.
					</p>
				)
			)}
			{items.length > 0 && (
				<div className="flex flex-wrap gap-3">
					<Link to="/anadir" className="btn btn-primary">
						<Icon name="plus" size={16} />
						Añadir pantalla
					</Link>
					<Link to="/enlaces" className="btn btn-secondary">
						Unir dos pantallas
					</Link>
					<Link to="/cuenta" className="btn btn-ghost">
						Mi cuenta y mis datos
					</Link>
				</div>
			)}
		</div>
	)
}

function SharedThumb({ id, name }: { id: string; name: string }) {
	const view = useQuery({ queryKey: ['shared-view', id], queryFn: () => api.getShared(id), retry: false })
	return view.data ? (
		<Thumb template={view.data.template} vars={view.data.vars as ServerVars} label={`Lo que muestra ${name}`} />
	) : null
}

// Sin pantallas: invitar, no pedir un formulario
function Welcome() {
	return (
		<section className="flex flex-col items-center py-6 text-center" aria-labelledby="vacio">
			<EmptyArt />
			<h2 id="vacio" className="media mt-4">
				Enciende tu pantalla y escanea el QR que muestra
			</h2>
			<p className="mt-2 max-w-md">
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
