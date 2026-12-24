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
	/** Botones y ajustes de la pantalla (debajo de la vista previa en escritorio) */
	controls?: ReactNode
	extra?: ReactNode
}) {
	useScreenColor(color)
	return (
		// shortcut: la segunda fila absorbe lo que sobre de la columna de datos, así los controles quedan bajo la pantalla
		<div className="grid gap-6 lg:grid-cols-[auto_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-8">
			{/* la placa no se pierde de vista: arriba en el móvil, quieta a la izquierda en el escritorio */}
			<section
				aria-labelledby="ahora"
				className="sticky top-0 z-10 bg-canvas py-2 lg:top-4 lg:col-start-1 lg:row-start-1 lg:w-[22rem] xl:w-[30rem]"
			>
				<h2 id="ahora" className="sr-only">
					{title}
				</h2>
				{screen}
			</section>
			<div className="space-y-6 lg:col-start-2 lg:row-span-2 lg:row-start-1">
				<section className="card" aria-labelledby="datos-vivo">
					<div className="border-b border-line px-4 py-3 sm:px-5">
						<h2 id="datos-vivo">Datos en vivo</h2>
						<p className="mt-1 text-sm text-fg-muted">Cada cambio se envía solo.</p>
					</div>
					{data}
				</section>
				{extra}
			</div>
			{controls && <div className="space-y-4 lg:col-start-1 lg:row-start-2">{controls}</div>}
		</div>
	)
}
