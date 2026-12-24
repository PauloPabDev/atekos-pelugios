// Los permisos dichos dentro de una frase: cada uno se prende y se apaga; apagado queda tachado
import { Fragment } from 'react'
import type { Permission } from '@atekos/shared'

export const PHRASES: [Permission, string][] = [
	['datos', 'cambiar los datos'],
	['plantillas', 'cambiar la plantilla'],
	['mensajes', 'mandarle eventos'],
]

const join = (i: number, n: number) => (i === 0 ? '' : i === n - 1 ? ' y ' : ', ')

/** «cambiar los datos y mandarle eventos», o «mirarla» */
export function permissionWords(permissions: Permission[]) {
	const words = PHRASES.filter(([p]) => permissions.includes(p)).map(([, w]) => w)
	return words.map((w, i) => `${join(i, words.length)}${w}`).join('') || 'mirarla'
}

export function Chip({
	on,
	label,
	busy,
	onClick,
	children,
}: {
	on: boolean
	/** nombre completo para quien no ve la frase; debe empezar por el texto visible */
	label?: string | undefined
	busy?: boolean
	onClick: () => void
	children: string
}) {
	return (
		<button type="button" className="w" aria-pressed={on} aria-label={label} disabled={busy} onClick={onClick}>
			{children}
		</button>
	)
}

export function Permisos({
	value,
	who,
	busy,
	onChange,
}: {
	value: Permission[]
	/** a quién se le dan, cuando hay varias personas */
	who?: string
	busy?: boolean
	onChange: (next: Permission[]) => void
}) {
	return (
		<>
			{PHRASES.map(([p, words], i) => {
				const on = value.includes(p)
				return (
					<Fragment key={p}>
						{join(i, PHRASES.length)}
						<Chip
							on={on}
							busy={busy}
							label={who ? `${words}: ${who}` : undefined}
							onClick={() => onChange(on ? value.filter((x) => x !== p) : [...value, p])}
						>
							{words}
						</Chip>
					</Fragment>
				)
			})}
		</>
	)
}
