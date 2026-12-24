// El único contenedor de la app: fijo abajo en el móvil, bajo la frase en el escritorio. Se cierra con «Listo»,
// Escape o Enter, y devuelve el foco a lo que la abrió.
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react'

export function Bandeja({
	title,
	close = 'Listo',
	onClose,
	children,
}: {
	title: ReactNode
	/** el texto del botón que la cierra */
	close?: string
	onClose: () => void
	children: ReactNode
}) {
	const id = useId()
	const box = useRef<HTMLDivElement>(null)

	useEffect(() => {
		const opener = document.activeElement as HTMLElement | null
		const node = box.current!
		// con ratón, o para escribir, se entra directo a la casilla; con el dedo, no se levanta el teclado solo
		const field = node.querySelector<HTMLElement>('[data-foco]') ?? node.querySelector<HTMLElement>('input, select')
		const typing = field instanceof HTMLInputElement && field.type === 'text' && field.inputMode !== 'numeric'
		if (field && (typing || window.matchMedia?.('(hover: hover)').matches)) field.focus({ preventScroll: true })
		else node.focus({ preventScroll: true })
		return () => opener?.focus?.({ preventScroll: true })
	}, [])

	const onKeyDown = (e: KeyboardEvent) => {
		const enter = e.key === 'Enter' && e.target instanceof HTMLInputElement
		if (e.key !== 'Escape' && !enter) return
		e.preventDefault()
		onClose()
	}

	return (
		<div ref={box} role="group" aria-labelledby={id} tabIndex={-1} className="bandeja" onKeyDown={onKeyDown}>
			<div className="flex items-center justify-between gap-3">
				<p id={id} className="font-semibold">
					{title}
				</p>
				<button type="button" className="btn btn-ghost -mr-3" onClick={onClose}>
					{close}
				</button>
			</div>
			<div>{children}</div>
		</div>
	)
}
