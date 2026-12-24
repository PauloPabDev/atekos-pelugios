// Las partes de una pantalla: cuelgan de la repisa
import { NavLink } from 'react-router'
import { Icono, type IconoName } from './Icono'

export type Pestana = { to: string; label: string; icon: IconoName; end?: boolean }

export function Pestanas({ label, tabs }: { label: string; tabs: Pestana[] }) {
	return (
		<nav aria-label={label} className="pestanas">
			{tabs.map((t) => (
				<NavLink key={t.to} to={t.to} end={!!t.end} className="enlace">
					<Icono name={t.icon} />
					{t.label}
				</NavLink>
			))}
		</nav>
	)
}
