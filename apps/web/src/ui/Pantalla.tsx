// La página de una pantalla: su nombre, cómo está, ella apoyada en la repisa, las pestañas colgando y debajo lo de la
// pestaña. Vale igual para el dueño y para el invitado.
import type { ReactNode } from 'react'
import { EnVivo } from './Estado'
import { Pestanas, type Pestana } from './Pestanas'

export function PaginaPantalla({
	name,
	online,
	note,
	preview,
	tabs,
	children,
}: {
	name: string
	online: boolean
	/** de quién es, o con cuántas personas se comparte */
	note?: ReactNode
	preview: ReactNode
	tabs: Pestana[]
	children: ReactNode
}) {
	return (
		<>
			<section aria-label="La pantalla" className="escena en-escena a-sangre">
				<h1>{name}</h1>
				<div className="flex flex-wrap items-center justify-center gap-x-4">
					<EnVivo online={online} />
					{note}
				</div>
				<div className={online ? 'w-full' : 'dormida w-full'}>{preview}</div>
			</section>
			<Pestanas label={`Partes de «${name}»`} tabs={tabs} />
			<div className="mx-auto mt-8 grid max-w-[35rem] gap-8">{children}</div>
		</>
	)
}

export const screenTabs = (base: string): Pestana[] => [
	{ to: base, label: 'Variables', icon: 'variables', end: true },
	{ to: `${base}/eventos`, label: 'Eventos', icon: 'eventos' },
	{ to: `${base}/compartir`, label: 'Compartir', icon: 'compartir' },
]
