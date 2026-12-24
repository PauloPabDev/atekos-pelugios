import type { Permission } from '@atekos/shared'
import { SectionTabs } from '../../components/SectionTabs'

export const PERMISSIONS: [Permission, string][] = [
	['mensajes', 'Enviar eventos'],
	['datos', 'Cambiar datos'],
	['plantillas', 'Cambiar plantillas'],
]

export const canDo = (permissions: Permission[]) =>
	['ver', ...PERMISSIONS.filter(([p]) => permissions.includes(p)).map(([, label]) => label.toLowerCase())].join(', ')

export const ScreenTabs = () => (
	<SectionTabs
		label="Pantallas"
		tabs={[
			{ to: '/displays', label: 'Mis pantallas', end: true },
			{ to: '/compartidas', label: 'Compartidas conmigo' },
			{ to: '/enlaces', label: 'Enlaces' },
		]}
	/>
)

export function PermissionChecks({ value, onChange }: { value: Permission[]; onChange: (next: Permission[]) => void }) {
	return (
		<fieldset className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
			<legend className="mb-1 text-fg-muted">Además de ver, puede:</legend>
			{PERMISSIONS.map(([p, label]) => (
				<label key={p} className="flex items-center gap-1.5">
					<input
						type="checkbox"
						checked={value.includes(p)}
						onChange={(e) => onChange(e.target.checked ? [...value, p] : value.filter((x) => x !== p))}
					/>
					{label}
				</label>
			))}
		</fieldset>
	)
}
