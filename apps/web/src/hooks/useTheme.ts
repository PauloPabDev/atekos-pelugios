import { useState } from 'react'

export type Theme = 'auto' | 'light' | 'dark'
const KEY = 'atekos-theme'

export function readTheme(): Theme {
	try {
		const t = localStorage.getItem(KEY)
		return t === 'light' || t === 'dark' ? t : 'auto'
	} catch {
		return 'auto' // almacenamiento bloqueado: se sigue al sistema
	}
}

// `auto` quita el atributo y manda prefers-color-scheme (index.css)
export function applyTheme(t: Theme) {
	if (t === 'auto') document.documentElement.removeAttribute('data-theme')
	else document.documentElement.setAttribute('data-theme', t)
}

export function useTheme() {
	const [theme, set] = useState(readTheme)
	return [
		theme,
		(t: Theme) => {
			try {
				if (t === 'auto') localStorage.removeItem(KEY)
				else localStorage.setItem(KEY, t)
			} catch {
				// sin almacenamiento: vale solo para esta visita
			}
			applyTheme(t)
			set(t)
		},
	] as const
}
