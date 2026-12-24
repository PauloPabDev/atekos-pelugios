// La vista en vivo de la pantalla, con su pie: si está en vivo y quién mandó el último dato
import type { ReactNode } from 'react'

export function Placa({
	online,
	note,
	last,
	children,
}: {
	online: boolean
	/** cómo va el último envío */
	note?: string | undefined
	last?: string | undefined
	children: ReactNode
}) {
	return (
		<div>
			<div className="placa">
				<div className={online ? undefined : 'opacity-60 grayscale'}>{children}</div>
			</div>
			<p className="mx-auto mt-2 flex max-w-[28.75rem] flex-wrap justify-between gap-x-4 text-sm lg:max-w-none">
				<strong className="font-bold">{online ? 'En vivo' : 'Sin conexión'}</strong>
				{/* siempre en la página: una región viva que aparece a la vez que su texto no se anuncia */}
				<span role="status">{note || last}</span>
			</p>
		</div>
	)
}
