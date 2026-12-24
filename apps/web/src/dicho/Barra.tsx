// La barra de palabras de una pantalla: Ahora, Plantillas, Compartir, Conectar y Ajustes. Todas las pantallas y la
// cuenta salen tocando «Atekos».
import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router'
import { hasDraft } from '../hooks/useDraft'

const KEY = 'atekos-pantalla'
// Fuera de una pantalla, pero parte de la barra: conservan la última que se miró
const OUTSIDE = /^\/(conectar|tokens)(\/|$)/

const remembered = () => {
	try {
		return localStorage.getItem(KEY) ?? undefined
	} catch {
		return undefined
	}
}

/** La ruta base de la pantalla en la que se está (`/displays/x` o `/compartidas/x`), o la última si se está en Conectar */
export function useScreenBase() {
	const { pathname } = useLocation()
	const here = /^\/(displays|compartidas)\/[^/]+/.exec(pathname)?.[0]
	useEffect(() => {
		if (!here) return
		try {
			localStorage.setItem(KEY, here)
		} catch {
			// sin almacenamiento: la barra no sale en Conectar
		}
	}, [here])
	return here ?? (OUTSIDE.test(pathname) ? remembered() : undefined)
}

export function Barra({ base }: { base: string }) {
	const { pathname } = useLocation()
	const own = base.startsWith('/displays/')
	// Solo mira lo que ya cargó la pantalla: las 1.x no se comparten y sus plantillas viven en otra ruta
	const display = useQuery<{ protocol?: number }>({ queryKey: ['display', base.split('/')[2]], enabled: false })
	const v1 = own && display.data !== undefined && display.data.protocol !== 2

	const items: [to: string, label: string, also?: RegExp][] = own
		? [
				[base, 'Ahora'],
				[`${base}/${v1 ? 'plantillas' : 'escena'}`, 'Plantillas'],
				...(v1 ? [] : ([[`${base}/compartir`, 'Compartir']] as [string, string][])),
				['/conectar', 'Conectar', OUTSIDE],
				[`${base}/ajustes`, 'Ajustes', /\/(ajustes|automatizar|avanzado|acciones|actividad|programas)(\/|$)/],
			]
		: [
				[base, 'Ahora'],
				[`${base}/plantillas`, 'Plantillas'],
				[`${base}/compartir`, 'Compartir'],
				['/conectar', 'Conectar', OUTSIDE],
			]

	return (
		<nav aria-label="Esta pantalla" className="palabras">
			{items.map(([to, label, also]) => (
				<Link key={label} to={to} aria-current={pathname === to || also?.test(pathname) ? 'page' : undefined}>
					{label}
					{to !== base && hasDraft(to) && (
						<>
							<span aria-hidden="true"> •</span>
							<span className="sr-only"> (sin guardar)</span>
						</>
					)}
				</Link>
			))}
		</nav>
	)
}
