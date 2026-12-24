// Lo que puede hacer una persona: una fila por permiso y toda la fila lo cambia
import type { Permission } from '@atekos/shared'

export const PERMISSIONS: [Permission, label: string, words: string][] = [
	['datos', 'Cambiar las variables', 'cambiar las variables'],
	['plantillas', 'Cambiar la plantilla', 'cambiar la plantilla'],
	['mensajes', 'Mandar eventos', 'mandar eventos'],
]

/** «cambiar las variables y mandar eventos», o «mirarla» */
export function permissionWords(permissions: Permission[]) {
	const words = PERMISSIONS.filter(([p]) => permissions.includes(p)).map(([, , w]) => w)
	if (!words.length) return 'mirarla'
	return words.length === 1 ? words[0]! : `${words.slice(0, -1).join(', ')} y ${words.at(-1)}`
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
		<ul className="grid gap-2">
			{PERMISSIONS.map(([p, label]) => {
				const on = value.includes(p)
				return (
					<li key={p}>
						<button
							type="button"
							role="switch"
							aria-checked={on}
							aria-label={who ? `${label}: ${who}` : label}
							aria-busy={busy}
							className="switch flex w-full! items-center justify-between! gap-4 text-left font-semibold"
							onClick={() => !busy && onChange(on ? value.filter((x) => x !== p) : [...value, p])}
						>
							<span>{label}</span>
							<span className="switch-track">
								<span className="switch-thumb" />
							</span>
						</button>
					</li>
				)
			})}
		</ul>
	)
}
