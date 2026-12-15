import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'
import * as api from '../api'
import { Problems } from '../components/Problems'
import { PageHeader } from '../components/ui'
import { useMe } from './community/common'
import { useTheme, type Theme } from '../hooks/useTheme'
import { useTitle } from '../hooks/useTitle'

const THEMES: [Theme, string][] = [
	['auto', 'Como el sistema'],
	['light', 'Claro'],
	['dark', 'Oscuro'],
]

export function Account() {
	useTitle('Cuenta')
	const me = useMe()
	const qc = useQueryClient()
	const navigate = useNavigate()
	const [theme, setTheme] = useTheme()
	const logout = useMutation({
		mutationFn: api.logout,
		onSuccess: () => {
			qc.removeQueries()
			navigate('/login')
		},
	})

	return (
		<div className="mx-auto max-w-xl space-y-6">
			<PageHeader title="Cuenta" />
			<section className="card divide-y divide-line" aria-label="Tus datos">
				<dl className="grid gap-3 p-4 text-sm sm:grid-cols-2 sm:p-5">
					<div>
						<dt className="text-fg-subtle">Usuario</dt>
						<dd className="font-medium break-all">{me?.username}</dd>
					</div>
					<div>
						<dt className="text-fg-subtle">Correo</dt>
						<dd className="font-medium break-all">{me?.email}</dd>
					</div>
				</dl>
				<div className="p-4 sm:p-5">
					<h2 id="aspecto" className="mb-2 text-sm">
						Aspecto
					</h2>
					<div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="aspecto">
						{THEMES.map(([value, label]) => (
							<button
								key={value}
								type="button"
								role="radio"
								aria-checked={theme === value}
								onClick={() => setTheme(value)}
								className={`btn ${theme === value ? 'btn-primary' : 'btn-secondary'}`}
							>
								{label}
							</button>
						))}
					</div>
				</div>
				<div className="flex flex-wrap items-center gap-3 p-4 sm:p-5">
					<button
						type="button"
						className="btn btn-secondary"
						onClick={() => logout.mutate()}
						disabled={logout.isPending}
					>
						Salir
					</button>
					<Problems lines={api.errorLines(logout.error)} />
				</div>
			</section>
			<p className="text-sm text-fg-muted">
				¿Eres desarrollador?{' '}
				<Link className="link" to="/contrato">
					Documentación técnica
				</Link>
			</p>
		</div>
	)
}
