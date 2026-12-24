import { useLayoutEffect } from 'react'
import { screenColor } from './color'

/** Mientras se vea una pantalla, el fondo de la app es su color; al salir vuelve el mango */
export function useScreenColor(value: unknown) {
	const color = screenColor(value)
	useLayoutEffect(() => {
		const root = document.documentElement
		root.style.setProperty('--k', color)
		const meta = document.querySelector('meta[name="theme-color"]')
		meta?.setAttribute(
			'content',
			getComputedStyle(root).getPropertyValue('--g').trim() === '#15102b' ? '#15102b' : color,
		)
		return () => {
			root.style.removeProperty('--k')
		}
	}, [color])
}
