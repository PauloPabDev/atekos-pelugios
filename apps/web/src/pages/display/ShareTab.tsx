import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import * as api from '../../api'
import { Icon } from '../../components/Icon'
import { People } from '../sharing/People'
import { LinkCard } from '../sharing/Links'
import type { D } from './DisplayLayout'

// «Compartir»: quién más entra en esta pantalla y con qué otras está enlazada
export function ShareTab({ d }: { d: D }) {
	const links = useQuery({ queryKey: ['links'], queryFn: api.listLinks })
	const mine = links.data?.filter((l) => l.displays.some((x) => x.id === d.id)) ?? []
	return (
		<div className="space-y-8">
			<section aria-labelledby="personas" className="space-y-3">
				<h2 id="personas" className="sr-only">
					Personas
				</h2>
				<People d={d} />
			</section>
			<section aria-labelledby="enlaces" className="space-y-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h2 id="enlaces">Enlaces</h2>
					<Link to="/enlaces" className="btn btn-secondary">
						{mine.length ? 'Ver todos' : 'Enlazar con otra pantalla'}
						<Icon name="chevron" size={16} />
					</Link>
				</div>
				{mine.length ? (
					<ul className="space-y-3">
						{mine.map((l) => (
							<LinkCard key={l.id} link={l} />
						))}
					</ul>
				) : (
					<p className="text-sm text-fg-muted">
						Enlázala con otra pantalla, tuya o de alguien que te la comparta, para mandaros mensajes, latidos o un chat.
					</p>
				)}
			</section>
		</div>
	)
}
