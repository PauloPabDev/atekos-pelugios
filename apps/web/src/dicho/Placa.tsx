// La vista en vivo de la pantalla, con su pie: si está en vivo y quién mandó el último dato
import type { ReactNode } from 'react'

export function Placa({ online, last, children }: { online: boolean; last?: string | undefined; children: ReactNode }) {
	return (
		<div>
			<div className="placa">
				<div className={online ? undefined : 'opacity-60 grayscale'}>{children}</div>
			</div>
			<p className="mx-auto mt-2 flex max-w-[28.75rem] flex-wrap justify-between gap-x-4 text-sm lg:max-w-none">
				<strong className="font-bold">{online ? 'En vivo' : 'Sin conexión'}</strong>
				{last && <span>{last}</span>}
			</p>
		</div>
	)
}
