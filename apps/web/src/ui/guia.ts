// Dónde va la visita guiada. Vive en el navegador: añadir la pantalla → ponerle una plantilla → listo.
import { useSyncExternalStore } from 'react'

export type Paso = 'anadir' | 'plantilla' | 'listo'
export type Guia = { paso: Paso; /** cuántas pantallas había al empezar */ antes?: number } | 'no' | null

const KEY = 'atekos-guia'
const listeners = new Set<() => void>()

function read(): string {
	try {
		return localStorage.getItem(KEY) ?? ''
	} catch {
		return 'no' // sin almacenamiento no hay visita
	}
}

export function setGuide(g: Guia) {
	try {
		if (g === null) localStorage.removeItem(KEY)
		else localStorage.setItem(KEY, g === 'no' ? g : JSON.stringify(g))
	} catch {
		return
	}
	listeners.forEach((l) => l())
}

export function parseGuide(raw: string): Guia {
	if (!raw) return null
	try {
		const g = JSON.parse(raw) as { paso?: unknown; antes?: number }
		if (g.paso === 'anadir' || g.paso === 'plantilla' || g.paso === 'listo') return g as Exclude<Guia, 'no' | null>
	} catch {
		// lo que no se entiende es como haberla saltado
	}
	return 'no'
}

export function useGuide(): Guia {
	const raw = useSyncExternalStore((l) => {
		listeners.add(l)
		return () => listeners.delete(l)
	}, read)
	return parseGuide(raw)
}

/** Desde «Más», o para quien acaba de recibir una pantalla compartida (ya la tiene: va directo a la plantilla) */
export function startGuide(canPickTemplate?: boolean) {
	if (canPickTemplate === undefined) setGuide({ paso: 'anadir' })
	else if (canPickTemplate) setGuide({ paso: 'plantilla' })
}

/** Se llama al poner una plantilla */
export function templatePut() {
	const g = parseGuide(read())
	if (g && g !== 'no' && g.paso === 'plantilla') setGuide({ paso: 'listo' })
}
