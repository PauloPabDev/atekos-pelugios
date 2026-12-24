// Cómo está la pantalla y cómo va el último cambio: siempre con palabra, además del color y el ícono
import { useEffect, useState } from 'react'
import { useLive } from '../hooks/useLive'
import type { SendStatus } from '../pages/screen/useAutoSend'
import { Icono } from './Icono'

export function EnVivo({ online }: { online: boolean }) {
	// sin enlace con el servidor no se sabe nada de la pantalla: nunca se afirma que está en vivo
	if (useLive().status === 'reconnecting')
		return (
			<span className="estado text-warning" data-state="reconnecting">
				<Icono name="espera" />
				Reconectando…
			</span>
		)
	return (
		<span className={`estado ${online ? 'text-success' : 'text-fg'}`} data-state={online ? 'online' : 'offline'}>
			<Icono name={online ? 'bien' : 'espera'} />
			{online ? 'En vivo' : 'Sin conexión'}
		</span>
	)
}

/** «Llegó a la pantalla» solo si la placa lo confirma; «Enviando» solo si tarda más de un segundo */
export function Envio({ status }: { status: SendStatus }) {
	const [slow, setSlow] = useState(false)
	useEffect(() => {
		setSlow(false)
		if (status.kind !== 'sending') return
		const t = setTimeout(() => setSlow(true), 1000)
		return () => clearTimeout(t)
	}, [status])

	const [text, icon, tone] =
		status.kind === 'arrived'
			? (['Llegó a la pantalla', 'bien', 'text-success'] as const)
			: status.kind === 'sent'
				? (['Enviado a la pantalla', 'bien', 'text-fg'] as const)
				: status.kind === 'saved'
					? (['Guardado. Llegará cuando la pantalla se conecte', 'espera', 'text-warning'] as const)
					: status.kind === 'sending' && slow
						? (['Enviando', 'espera', 'text-warning'] as const)
						: []

	// la región está siempre: una que aparece a la vez que su texto no se anuncia
	return (
		<p role="status" className="empty:hidden">
			{text && (
				<span className={`estado ${tone}`}>
					<Icono name={icon} />
					{text}
				</span>
			)}
		</p>
	)
}
