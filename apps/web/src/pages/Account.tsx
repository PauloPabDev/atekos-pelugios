import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'
import * as api from '../api'
import { Problems } from '../components/Problems'
import { useMe } from './community/common'
import { useTheme, type Theme } from '../hooks/useTheme'
import { useTitle } from '../hooks/useTitle'
import { startGuide } from '../ui/guia'

const THEMES: [Theme, string][] = [
	['auto', 'Como el sistema'],
	['light', 'Claro'],
	['dark', 'Oscuro'],
]

export function Account() {
	useTitle('Más')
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
			<h1>Más</h1>
			<ul aria-label="Más cosas" className="filas">
				{(
					[
						['/conectar', 'Conectar una IA', 'ChatGPT, Claude u otro agente'],
						['/enlaces', 'Unir dos pantallas', 'Mensajes, latidos y chat'],
						['/programas', 'Programas', 'Cambios a una hora'],
						['/plantillas', 'Mis plantillas', 'Las que has guardado'],
					] as const
				).map(([to, title, desc]) => (
					<li key={to} className="fila">
						<div>
							<span className="font-semibold">{title}</span>
							<small className="block">{desc}</small>
						</div>
						<Link to={to} className="btn btn-secondary" aria-label={title}>
							Abrir
						</Link>
					</li>
				))}
				<li className="fila">
					<div>
						<span className="font-semibold">Visita guiada</span>
						<small className="block">Añadir una pantalla y ponerle una plantilla</small>
					</div>
					<button
						type="button"
						className="btn btn-secondary"
						onClick={() => {
							startGuide()
							navigate('/displays')
						}}
					>
						Ver la visita guiada
					</button>
				</li>
			</ul>
			<section className="grid gap-6" aria-label="Tu cuenta">
				<dl className="grid gap-3 sm:grid-cols-2">
					<div>
						<dt className="font-semibold">Usuario</dt>
						<dd className="break-all">{me?.username}</dd>
					</div>
					<div>
						<dt className="font-semibold">Correo</dt>
						<dd className="break-all">{me?.email}</dd>
					</div>
				</dl>
				<div>
					<h2 id="aspecto" className="mb-2">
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
								className="btn btn-secondary aria-checked:bg-fg aria-checked:text-canvas"
							>
								{label}
							</button>
						))}
					</div>
				</div>
				<div className="flex flex-wrap items-center gap-3">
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
