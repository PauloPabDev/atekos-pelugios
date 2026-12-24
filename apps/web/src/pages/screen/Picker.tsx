// «Que muestre…»: las plantillas en grande. Tocar una la prueba en la placa de arriba, sin ponerla; la bandeja dice
// qué reemplaza y quién la puso.
import { useState, type ReactNode } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { AssetInput, ServerVars, TemplateV2 } from '@atekos/shared/v2'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { Bandeja } from '../../dicho/Bandeja'
import { useScreenColor } from '../../dicho/useScreenColor'
import { Thumb } from '../community/common'
import { EXPLAIN } from '../display/common'
import { colorOf, templateDocs } from './LiveData'

export type Choice = {
	key: string
	name: string
	desc?: string | undefined
	/** ausente: todavía cargando, o solo su dueño la puede ver */
	template?: TemplateV2 | undefined
	/** la que está puesta */
	current?: boolean
	/** datos que se quitarían al ponerla */
	pruned?: string[]
	put: () => Promise<unknown>
}
export type Group = { title: string; items: Choice[] }

export function Picker({
	placa,
	groups,
	current,
	assets,
	replaces,
	onPut,
	children,
}: {
	/** pinta la placa con la plantilla que se está probando (o la puesta, si no hay prueba) */
	placa: (tried: Choice | undefined) => ReactNode
	groups: Group[]
	current: { template: TemplateV2; vars: ServerVars }
	assets?: Record<string, AssetInput> | undefined
	/** quién puso la de ahora, si se sabe */
	replaces: { name: string; who?: string | undefined }
	onPut: (c: Choice) => void
	children?: ReactNode
}) {
	const [triedKey, setTried] = useState<string>()
	const tried = groups.flatMap((g) => g.items).find((c) => c.key === triedKey && !c.current)
	const shown = tried?.template ?? current.template
	useScreenColor(colorOf(templateDocs(shown), tried?.template ? {} : current.vars))
	const put = useMutation({
		mutationFn: async (c: Choice) => {
			await c.put()
			return c
		},
		onSuccess: (c) => {
			setTried(undefined)
			onPut(c)
		},
	})

	return (
		<div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-[4vw]">
			<section aria-label="La pantalla" className="sticky top-0 z-10 bg-canvas py-2 lg:top-4">
				{placa(tried)}
			</section>
			<div className="mt-4 min-w-0 space-y-8 lg:mt-0">
				<p className="media">Que muestre…</p>
				{groups
					.filter((g) => g.items.length)
					.map((g) => (
						<section key={g.title} aria-label={g.title}>
							<h2>{g.title}</h2>
							<ul className="mt-1 divide-y-2 divide-line">
								{g.items.map((c) => (
									<li key={c.key}>
										<button
											type="button"
											className="opc"
											aria-pressed={c.key === (tried?.key ?? triedKey) ? !c.current : !!c.current && !tried}
											onClick={() => setTried(c.current ? undefined : c.key)}
										>
											<span className="min-w-0">
												<b>{c.name}</b>
												<small>
													{c.current && 'Puesta ahora. '}
													{c.desc}
												</small>
											</span>
											<span aria-hidden="true" className="opc-mini">
												{c.template && <Thumb template={c.template} assets={c.current ? assets : undefined} label="" />}
											</span>
										</button>
									</li>
								))}
							</ul>
						</section>
					))}
				{children}
				{tried && (
					<>
						<Bandeja
							key={tried.key}
							title={`Reemplaza ${replaces.name}${replaces.who ? `, la puso ${replaces.who}` : ''}.`}
							close="Dejar la de ahora"
							onClose={() => setTried(undefined)}
						>
							<div className="space-y-3">
								{!!tried.pruned?.length && (
									<p>
										Se quitarán estos datos, que la nueva no usa: <strong>{tried.pruned.join(', ')}</strong>.
									</p>
								)}
								{!tried.template && <p>Solo su dueño la puede ver antes de ponerla.</p>}
								<Problems lines={api.errorLines(put.error, EXPLAIN)} />
								<button
									type="button"
									className="btn btn-primary w-full"
									disabled={put.isPending}
									onClick={() => put.mutate(tried)}
								>
									Poner {tried.name}
								</button>
							</div>
						</Bandeja>
						<div aria-hidden="true" className="h-[30dvh] lg:hidden" />
					</>
				)}
			</div>
		</div>
	)
}
