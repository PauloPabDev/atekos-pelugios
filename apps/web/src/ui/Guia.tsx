// La visita guiada: una nota abajo que dice qué tocar en cada sitio, sin tapar ni bloquear. Se salta cuando se quiera.
import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLocation } from 'react-router'
import * as api from '../api'
import { setGuide, useGuide, type Paso } from './guia'

const NUMBER: Record<Paso, number> = { anadir: 1, plantilla: 2, listo: 3 }

function say(paso: Paso, pathname: string): string {
	const [, root = '', id = '', part = ''] = pathname.split('/')
	const screen = (root === 'displays' || root === 'compartidas') && !!id
	if (paso === 'anadir') {
		if (root === 'anadir' || root === 'v')
			return 'Enciende tu pantalla y sigue sus tres códigos QR. Cuando quede añadida, seguimos solos.'
		if (root === 'displays' && !id) return 'Toca «Añadir una pantalla».'
		return 'Vuelve a «Mis pantallas» y toca «Añadir una pantalla».'
	}
	if (paso === 'plantilla') {
		if (screen && (part === 'escena' || part === 'plantillas'))
			return 'Toca la plantilla que quieras («Hola, mundo» sirve para probar) y confirma con «Poner».'
		if (screen && !part) return 'Toca «Cambiar plantilla».'
		if (screen) return 'Ve a «Variables» y toca «Cambiar plantilla».'
		return 'Abre tu pantalla desde «Mis pantallas».'
	}
	return 'Listo: tu pantalla ya muestra esa plantilla. En «Variables» cambias lo que dice.'
}

export function Guia() {
	const guide = useGuide()
	const { pathname } = useLocation()
	const active = guide && guide !== 'no' ? guide : undefined
	// solo se pregunta cuando hace falta: en marcha, o para saber si ofrecerla
	const displays = useQuery({
		queryKey: ['displays'],
		queryFn: api.listDisplays,
		enabled: !!active || (guide === null && pathname === '/displays'),
	})
	const count = displays.data?.length
	const paso = active?.paso
	// Se ofrece sola una vez: a quien entra a «Mis pantallas» y no tiene ninguna
	const offer = guide === null && pathname === '/displays' && count === 0

	useEffect(() => {
		if (active?.paso !== 'anadir' || count === undefined) return
		if (active.antes === undefined) setGuide({ paso: 'anadir', antes: count })
		else if (count > active.antes) setGuide({ paso: 'plantilla' })
	}, [active?.paso, active?.antes, count])

	useEffect(() => {
		if (paso) document.body.dataset.guia = paso
		return () => {
			delete document.body.dataset.guia
		}
	}, [paso])

	if (!paso && !offer) return null
	return (
		<aside aria-label="Visita guiada" className="guia">
			<div role="status" className="grid gap-1">
				<p className="nota font-semibold">{paso ? `Visita guiada, paso ${NUMBER[paso]} de 3` : 'Visita guiada'}</p>
				<p>{paso ? say(paso, pathname) : 'Te enseño a añadir tu pantalla y a ponerle una plantilla.'}</p>
			</div>
			<div className="flex flex-wrap justify-end gap-2">
				{offer && (
					<button type="button" className="btn btn-secondary" onClick={() => setGuide({ paso: 'anadir' })}>
						Empezar
					</button>
				)}
				{paso === 'anadir' && !!count && (
					<button type="button" className="btn btn-secondary" onClick={() => setGuide({ paso: 'plantilla' })}>
						Ya la tengo añadida
					</button>
				)}
				<button type="button" className="btn btn-ghost" onClick={() => setGuide('no')}>
					{paso === 'listo' ? 'Terminar' : 'Saltar'}
				</button>
			</div>
		</aside>
	)
}
