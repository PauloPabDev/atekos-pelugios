// La pieza que se toca y cambia: un botón dentro de la frase. Un número además se arrastra a los lados y responde a
// las flechas; lo demás abre la bandeja. Una opción apagada queda tachada (aria-pressed).
import { useRef, type KeyboardEvent, type PointerEvent, type Ref } from 'react'

export type Numero = { value: number; step?: number; min?: number; max?: number; onChange: (v: number) => void }

const UMBRAL = 6

export const clampStep = ({ min = -Infinity, max = Infinity, step = 1 }: Numero, value: number) => {
	// sin los decimales que se cuelan al sumar en coma flotante
	const places = `${step}`.split('.')[1]?.length ?? 0
	return Math.min(max, Math.max(min, Number(value.toFixed(places))))
}

export function Palabra({
	text,
	label,
	open,
	on,
	number,
	onClick,
	ref,
}: {
	/** lo que se ve en la pastilla */
	text: string
	/** nombre del dato; con él se dice «Ventas: 7. Toca para cambiar» */
	label?: string | undefined
	/** con bandeja: si está abierta */
	open?: boolean | undefined
	/** se prende y se apaga */
	on?: boolean | undefined
	number?: Numero | undefined
	onClick: () => void
	ref?: Ref<HTMLButtonElement> | undefined
}) {
	const drag = useRef<{ x: number; value: number; moved: boolean }>(null)
	const step = number?.step ?? 1

	const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
		if (!number || e.button !== 0) return
		drag.current = { x: e.clientX, value: number.value, moved: false }
		e.currentTarget.setPointerCapture?.(e.pointerId)
	}
	const onPointerMove = (e: PointerEvent) => {
		const d = drag.current
		if (!d || !number) return
		const dx = e.clientX - d.x
		d.moved ||= Math.abs(dx) > UMBRAL
		if (!d.moved) return
		// con muchos pasos posibles, el dedo avanza más rápido
		const many = ((number.max ?? 1000) - (number.min ?? 0)) / step > 100
		number.onChange(clampStep(number, d.value + Math.round(dx / (many ? 3 : 7)) * step))
	}
	const onKeyDown = (e: KeyboardEvent) => {
		const sign = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]
		if (!number || !sign) return
		e.preventDefault()
		number.onChange(clampStep(number, number.value + sign * step))
	}

	return (
		<button
			type="button"
			ref={ref}
			className={number ? 'w num' : 'w'}
			aria-label={label === undefined ? undefined : `${label}: ${text}. Toca para cambiar`}
			aria-expanded={open}
			aria-pressed={on}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerCancel={() => (drag.current = null)}
			onKeyDown={onKeyDown}
			onClick={(e) => {
				// Safari no enfoca un botón al tocarlo y la bandeja debe saber adónde volver
				e.currentTarget.focus({ preventScroll: true })
				// soltar tras arrastrar no abre la bandeja
				const moved = drag.current?.moved
				drag.current = null
				if (!moved) onClick()
			}}
		>
			{text}
		</button>
	)
}
