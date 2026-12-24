// Lo único que se pone encima: pregunta antes de algo que afecta a otros o no se deshace. En el celular sube desde
// abajo; se cierra con Escape o tocando fuera.
import { useEffect, useId, useRef, type ReactNode } from 'react'

export function Hoja({ titulo, onClose, children }: { titulo: ReactNode; onClose: () => void; children: ReactNode }) {
	const ref = useRef<HTMLDialogElement>(null)
	const id = useId()

	useEffect(() => {
		const opener = document.activeElement as HTMLElement | null
		ref.current!.showModal()
		return () => opener?.focus?.({ preventScroll: true })
	}, [])

	return (
		<dialog
			ref={ref}
			className="hoja"
			aria-labelledby={id}
			onCancel={(e) => {
				e.preventDefault()
				onClose()
			}}
			onKeyDown={(e) => {
				if (e.key !== 'Escape') return
				e.preventDefault()
				onClose()
			}}
			// el fondo es del propio dialog: un toque en él no cae en ningún hijo
			onClick={(e) => e.target === ref.current && onClose()}
		>
			<h2 id={id}>{titulo}</h2>
			{children}
		</dialog>
	)
}
