// La pantalla de una persona, sea su dueña o no: se ve primero y a su lado se cambian los datos. Quien la monta decide
// por sus permisos qué recibe cada hueco.
import type { ReactNode } from 'react'
import { useScreenColor } from '../../dicho/useScreenColor'

export function ScreenPage({
	title = 'Así se ve ahora',
	color,
	screen,
	data,
	controls,
	extra,
}: {
	title?: string
	/** el color que muestra la pantalla: pinta el fondo de la app */
	color?: unknown
	/** La vista previa, con lo que ya se está escribiendo */
	screen: ReactNode
	/** Los datos en vivo: lo primero después de la pantalla */
	data: ReactNode
	/** Botones y ajustes de la pantalla */
	controls?: ReactNode
	extra?: ReactNode
}) {
	useScreenColor(color)
	return (
		<div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-[4vw]">
			{/* la placa no se pierde de vista: arriba en el móvil, quieta a la izquierda en el escritorio */}
			<section aria-labelledby="ahora" className="sticky top-0 z-10 bg-canvas py-2 lg:top-4">
				<h2 id="ahora" className="sr-only">
					{title}
				</h2>
				{screen}
			</section>
			<div className="mt-4 min-w-0 space-y-8 lg:mt-0">
				<section aria-labelledby="datos-vivo">
					<h2 id="datos-vivo" className="sr-only">
						Datos en vivo
					</h2>
					{data}
				</section>
				{controls}
				{extra}
			</div>
		</div>
	)
}
