import { useState, type FormEvent } from 'react'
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
			<MyData />
			<p className="text-sm text-fg-muted">
				¿Eres desarrollador?{' '}
				<Link className="link" to="/contrato">
					Documentación técnica
				</Link>
			</p>
		</div>
	)
}

// «Mis datos»: lo que tienes en la comunidad, descargarlo todo y borrar la cuenta
function MyData() {
	const qc = useQueryClient()
	const navigate = useNavigate()
	const [confirming, setConfirming] = useState(false)
	const remove = useMutation({
		mutationFn: api.deleteAccount,
		onSuccess: () => {
			qc.removeQueries()
			navigate('/login', { replace: true })
		},
	})
	const onSubmit = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault()
		remove.mutate(String(new FormData(e.currentTarget).get('password')))
	}

	return (
		<section className="card divide-y divide-line" aria-labelledby="mis-datos">
			<div className="space-y-2 p-4 sm:p-5">
				<h2 id="mis-datos" className="text-sm">
					Mis datos
				</h2>
				<ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
					<li>
						<Link className="link" to="/galeria?mine=true">
							Mis publicaciones
						</Link>
					</li>
					<li>
						<Link className="link" to="/galeria?liked=true">
							Mis favoritas
						</Link>
					</li>
					<li>
						<Link className="link" to="/plantillas">
							Mi biblioteca
						</Link>
					</li>
				</ul>
				<p className="text-sm text-fg-muted">
					Tu correo nunca se muestra a otras personas: en la galería solo sale tu nombre de usuario.
				</p>
				<a className="btn btn-secondary" href={api.EXPORT_URL} download>
					Descargar mis datos
				</a>
			</div>
			<div className="space-y-3 p-4 sm:p-5">
				{confirming ? (
					<form className="space-y-3" onSubmit={onSubmit}>
						<p className="alert alert-warning">
							Se borran tu cuenta, tus pantallas y dispositivos (las placas quedan desvinculadas), tu biblioteca, tus
							publicaciones, comentarios y me gusta. No se puede deshacer. Las copias que otras personas guardaron de
							tus publicaciones siguen en sus bibliotecas.
						</p>
						<label className="field">
							Escribe tu contraseña para confirmar
							<input name="password" type="password" required autoComplete="current-password" />
						</label>
						<div className="flex flex-wrap gap-2">
							<button className="btn btn-danger" disabled={remove.isPending} aria-busy={remove.isPending}>
								Borrar mi cuenta
							</button>
							<button type="button" className="btn btn-ghost" onClick={() => setConfirming(false)}>
								Cancelar
							</button>
						</div>
						<Problems lines={api.errorLines(remove.error, { wrong_password: 'La contraseña no es correcta.' })} />
					</form>
				) : (
					<button type="button" className="btn btn-ghost" onClick={() => setConfirming(true)}>
						Borrar mi cuenta…
					</button>
				)}
			</div>
		</section>
	)
}
