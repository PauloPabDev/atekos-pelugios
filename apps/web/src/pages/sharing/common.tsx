import type { Activity, Permission } from '@atekos/shared'
import { SectionTabs } from '../../components/SectionTabs'
import { ago } from '../../labels'

export const PERMISSIONS: [Permission, string][] = [
	['mensajes', 'Enviar eventos'],
	['datos', 'Cambiar datos'],
	['plantillas', 'Cambiar escenas'],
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

export function ActivityList({ items }: { items: Activity[] }) {
	return (
		<section className="card p-4">
			<h2 className="mb-2">Quién hizo qué</h2>
			{items.length ? (
				<ul className="divide-y divide-line text-sm">
					{items.map((a) => (
						<li key={a.id} className="py-1.5 break-words">
							<strong>{a.who}</strong> {a.action} {a.detail} <span className="text-fg-muted">· {ago(a.at)}</span>
						</li>
					))}
				</ul>
			) : (
				<p className="text-sm text-fg-muted">Todavía nada.</p>
			)}
		</section>
	)
}
