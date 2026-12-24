// «Cambiar plantilla»: cada una apoyada en la repisa. Al tocar una se pregunta antes, con la de ahora y la nueva a la
// vista, porque reemplaza lo que ven todos.
import { useState, type CSSProperties, type ReactNode } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { AssetInput, ServerVars, TemplateV2 } from '@atekos/shared/v2'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { templatePut } from '../../ui/guia'
import { Hoja } from '../../ui/Hoja'
import { Thumb } from '../community/common'
import { EXPLAIN } from '../display/common'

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
	groups,
	current,
	assets,
	note,
	onPut,
	children,
}: {
	groups: Group[]
	/** la puesta */
	current: { name: string; template: TemplateV2; vars?: ServerVars | undefined }
	assets?: Record<string, AssetInput> | undefined
	/** a quién más le cambia, si se comparte */
	note?: string | undefined
	onPut: (c: Choice) => void
	children?: ReactNode
}) {
	const [asked, setAsked] = useState<Choice>()
	const put = useMutation({
		mutationFn: async (c: Choice) => {
			await c.put()
			return c
		},
		onSuccess: (c) => {
			setAsked(undefined)
			templatePut()
			onPut(c)
		},
	})
	const picture = (
		c: { template?: TemplateV2 | undefined },
		pictures?: Record<string, AssetInput>,
		vars?: ServerVars,
	) =>
		c.template ? (
			<Thumb template={c.template} assets={pictures} vars={vars} label="" />
		) : (
			<span className="hueco" style={{ width: 140 } as CSSProperties} />
		)

	return (
		<div className="grid gap-12">
			{groups
				.filter((g) => g.items.length)
				.map((g) => (
					<section key={g.title} aria-label={g.title} className="grid gap-2">
						<h2>{g.title}</h2>
						<ul className="estante">
							{g.items.map((c) => (
								<li key={c.key}>
									<button
										type="button"
										className="puesto"
										aria-pressed={!!c.current}
										onClick={() => {
											if (c.current) return
											put.reset()
											setAsked(c)
										}}
									>
										<span className="arriba" aria-hidden="true">
											{c.current ? picture(current, assets, current.vars) : picture(c)}
										</span>
										<span className="abajo">
											<span className="nombre">{c.name}</span>
											{c.current && <small>Puesta ahora</small>}
											{c.desc && <small>{c.desc}</small>}
										</span>
									</button>
								</li>
							))}
						</ul>
					</section>
				))}
			{children}
			{asked && (
				<Hoja titulo={`¿Cambiar ${current.name} por ${asked.name}?`} onClose={() => setAsked(undefined)}>
					<div className="flex flex-wrap items-end justify-center gap-6" aria-hidden="true">
						{picture(current, assets, current.vars)}
						{picture(asked)}
					</div>
					<div className="grid gap-2">
						{note && <p>{note}</p>}
						{!!asked.pruned?.length && (
							<p>
								Se quitarán estas variables, que la nueva no usa: <strong>{asked.pruned.join(', ')}</strong>.
							</p>
						)}
						{!asked.template && <p>Solo su dueño la puede ver antes de ponerla.</p>}
					</div>
					<Problems lines={api.errorLines(put.error, EXPLAIN)} />
					<div className="flex flex-wrap gap-2">
						<button
							type="button"
							className="btn btn-primary"
							disabled={put.isPending}
							onClick={() => put.mutate(asked)}
						>
							Poner {asked.name}
						</button>
						<button type="button" className="btn btn-secondary" onClick={() => setAsked(undefined)}>
							Dejar {current.name}
						</button>
					</div>
				</Hoja>
			)}
		</div>
	)
}
