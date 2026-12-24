// La pestaña «Compartir»: quién más entra en esta pantalla y qué pasó en ella
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import * as api from '../../api'
import { Antes } from '../../ui/Antes'
import { LinkCard } from '../sharing/Links'
import { People } from '../sharing/People'
import type { D } from './DisplayLayout'
import { DisplayPage, useMembers } from './DisplayPage'

export function ShareTab({ d }: { d: D }) {
	const links = useQuery({ queryKey: ['links'], queryFn: api.listLinks })
	const mine = links.data?.filter((l) => l.displays.some((x) => x.id === d.id)) ?? []
	const members = useMembers(d.deviceId)
	return (
		<DisplayPage d={d}>
			<h2 className="sr-only">Compartir</h2>
			<People d={d} />
			{mine.length > 0 && (
				<section aria-labelledby="enlaces" className="grid gap-4">
					<div className="fila">
						<h2 id="enlaces">Enlaces</h2>
						<Link to="/enlaces" className="btn btn-secondary">
							Ver todos
						</Link>
					</div>
					<ul className="filas">
						{mine.map((l) => (
							<LinkCard key={l.id} link={l} />
						))}
					</ul>
				</section>
			)}
			<Antes items={members.data?.activity ?? []} />
		</DisplayPage>
	)
}
