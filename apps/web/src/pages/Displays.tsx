// «Mis pantallas»: las propias y las que me comparten, cada una apoyada en la repisa con lo que muestra
import { type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import type { ServerVars } from '@atekos/shared/v2'
import * as api from '../api'
import { ConnectionBadge, lastSeen } from '../components/ConnectionBadge'
import { Problems } from '../components/Problems'
import { ScreenThumb } from '../components/ScreenThumb'
import { Loading } from '../components/ui'
import { useLive } from '../hooks/useLive'
import { useTitle } from '../hooks/useTitle'
import { EnVivo } from '../ui/Estado'
import { Icono } from '../ui/Icono'
import { Thumb } from './community/common'
import { Invitation } from './sharing/Shared'

// Lo usan las pestañas de una pantalla 1.x: el badge de siempre, con el estado de conexión de verdad
export { lastSeen }
export const Online = ({ online }: { online: boolean }) => <ConnectionBadge online={online} compact />

type Item = {
	key: string
	to: string
	name: string
	online?: boolean | undefined
	note?: string | undefined
	mini: ReactNode
}

export function Displays() {
	useTitle('Mis pantallas')
	const qc = useQueryClient()
	const { find, ready } = useLive()
	// Sin polling: el flujo en vivo avisa de lo que cambia (altas, bajas, conexiones)
	const displays = useQuery({ queryKey: ['displays'], queryFn: api.listDisplays })
	const shared = useQuery({ queryKey: ['shared'], queryFn: api.listShared, retry: false, refetchInterval: 5000 })
	const act = useMutation({
		mutationFn: (fn: () => Promise<void>) => fn(),
		onSuccess: () => qc.invalidateQueries({ queryKey: ['shared'] }),
	})

	const own: Item[] = (displays.data ?? []).map((d) => {
		const live = find(d.id)
		const online = ready ? (live?.online ?? d.online) : d.online
		return {
			key: d.id,
			to: `/displays/${d.deviceId}`,
			name: d.name,
			online,
			note: live?.lastAlert?.msg,
			mini: <ScreenThumb hardwareId={d.deviceId} name={d.name} />,
		}
	})
	const theirs: Item[] = (shared.data?.displays ?? []).map((d) => ({
		key: d.id,
		to: `/compartidas/${d.id}`,
		name: d.name,
		note: d.paused ? `De ${d.owner}, acceso en pausa` : `De ${d.owner}`,
		mini: <SharedThumb id={d.id} name={d.name} />,
	}))
	const items = [...own, ...theirs]
	const loaded = !!displays.data && !shared.isPending

	return (
		<div className="grid gap-8">
			<div className="flex flex-wrap items-center justify-between gap-4">
				<h1>Mis pantallas</h1>
				{items.length > 0 && (
					<Link to="/anadir" className="btn btn-secondary" data-guia-destino="anadir">
						Añadir una pantalla
					</Link>
				)}
			</div>
			<Problems
				lines={[...api.errorLines(displays.error), ...api.errorLines(shared.error), ...api.errorLines(act.error)]}
			/>
			{shared.data?.invitations.map((i) => (
				<Invitation key={i.id} invitation={i} run={(fn) => act.mutate(fn)} />
			))}
			{displays.isPending && <Loading />}
			{loaded && items.length === 0 && <Empty />}
			{items.length > 0 && (
				<ul aria-label="Pantallas" className="estante a-sangre">
					{items.map((i) => (
						<li key={i.key}>
							<Link to={i.to} className="puesto">
								<span className={i.online === false ? 'arriba dormida' : 'arriba'} aria-hidden="true">
									{i.mini}
								</span>
								<span className="abajo">
									<span className="nombre">{i.name}</span>
									{i.online !== undefined && <EnVivo online={i.online} />}
									{i.note && <small>{i.note}</small>}
								</span>
							</Link>
						</li>
					))}
				</ul>
			)}
			{!!shared.data?.blocks.length && (
				<details>
					<summary>Personas bloqueadas</summary>
					<ul className="filas mt-2">
						{shared.data.blocks.map((b) => (
							<li key={b.userId} className="fila">
								<span>{b.username}</span>
								<button
									type="button"
									className="btn btn-secondary"
									aria-label={`Desbloquear a ${b.username}`}
									onClick={() => act.mutate(() => api.unblockUser(b.userId))}
								>
									Desbloquear
								</button>
							</li>
						))}
					</ul>
				</details>
			)}
		</div>
	)
}

function SharedThumb({ id, name }: { id: string; name: string }) {
	const view = useQuery({ queryKey: ['shared-view', id], queryFn: () => api.getShared(id), retry: false })
	return view.data ? (
		<Thumb template={view.data.template} vars={view.data.vars as ServerVars} label={`Lo que muestra ${name}`} />
	) : (
		<span className="hueco" />
	)
}

function Empty() {
	return (
		<section className="grid justify-items-center gap-6 text-center" aria-labelledby="vacio">
			<div className="escena a-sangre w-screen" aria-hidden="true">
				<span className="hueco" />
			</div>
			<p id="vacio">Aquí van tus pantallas. Enciende la tuya y añádela.</p>
			<Link to="/anadir" className="btn btn-primary" data-guia-destino="anadir">
				<Icono name="sumar" />
				Añadir una pantalla
			</Link>
		</section>
	)
}
