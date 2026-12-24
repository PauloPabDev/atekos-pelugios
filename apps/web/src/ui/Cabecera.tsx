// La cabecera: dónde estoy y cómo vuelvo. En «Mis pantallas», la marca y «Más»; dentro, un «‹ a dónde vuelves»
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router'
import type { User } from '@atekos/shared'
import * as api from '../api'
import { Icono } from './Icono'

type Back = { to: string; label: string }

function useBack(): Back | undefined {
	const [, root = '', id = '', part = ''] = useLocation().pathname.split('/')
	const picking = (root === 'displays' && part === 'escena') || (root === 'compartidas' && part === 'plantillas')
	// «‹ Escritorio»: el nombre ya está en caché porque se viene de su página
	const own = useQuery({
		queryKey: ['display', id],
		queryFn: () => api.getDisplay(id),
		enabled: picking && root === 'displays',
	})
	const theirs = useQuery({
		queryKey: ['shared-view', id],
		queryFn: () => api.getShared(id),
		enabled: picking && root === 'compartidas',
	})

	if (root === 'displays' && !id) return undefined
	if (picking) return { to: `/${root}/${id}`, label: (root === 'displays' ? own : theirs).data?.name ?? 'La pantalla' }
	if (root === 'displays' && ['ajustes', 'automatizar', 'acciones', 'actividad'].includes(part))
		return { to: `/displays/${id}/mas`, label: 'Más' }
	return { to: '/displays', label: 'Mis pantallas' }
}

export function Cabecera({ user }: { user?: User | undefined }) {
	const { pathname } = useLocation()
	const back = useBack()
	return (
		<header className="mx-auto flex min-h-14 w-full max-w-5xl items-center justify-between gap-4 px-(--margen) py-2">
			{back && user ? (
				<Link to={back.to} className="enlace min-w-0">
					<Icono name="volver" />
					<span className="truncate">{back.label}</span>
				</Link>
			) : (
				<Link to="/" className="enlace text-lg">
					Atekos
				</Link>
			)}
			{user ? (
				!back && (
					<Link to="/cuenta" className="enlace">
						<Icono name="mas" />
						Más
					</Link>
				)
			) : (
				<Link to={`/login?next=${encodeURIComponent(pathname)}`} className="btn btn-secondary">
					Entrar
				</Link>
			)}
		</header>
	)
}
