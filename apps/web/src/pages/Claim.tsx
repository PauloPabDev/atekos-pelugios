// /v/:code — la página a la que lleva el último QR de la pantalla (SPEC-2.4 §3.3)
import { useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import * as api from '../api'
import { Icon } from '../components/Icon'
import { Loading } from '../components/ui'
import { useTitle } from '../hooks/useTitle'
import { useMeQuery } from './community/common'

const EXPIRED = 'Este código ya no vale. Vuelve a mirar tu pantalla: ya muestra un QR nuevo.'

// Cada fallo con lo que la persona puede hacer; lo que no conocemos, tal cual lo dice el servidor
function explain(e: Error): { text: string; retry?: boolean } {
	if (!(e instanceof api.HttpError))
		return { text: 'No hay conexión con el servidor. Comprueba tu internet e inténtalo otra vez.', retry: true }
	const code = e.body.error
	if (e.status === 404) return { text: EXPIRED }
	if (code === 'claim_used')
		return { text: 'Este código ya se usó: la pantalla ya está vinculada. Mira en tus pantallas.' }
	if (code === 'owned_by_other')
		return { text: 'Esta pantalla pertenece a otra cuenta. Si es tuya, entra con esa cuenta para vincularla.' }
	if (e.status === 429)
		return { text: 'Demasiados intentos seguidos. Espera un minuto y vuelve a probar.', retry: true }
	if (e.status === 401) return { text: 'Tu sesión ha caducado. Entra de nuevo para continuar.' }
	if (e.status >= 500) return { text: 'El servidor no responde ahora mismo. Inténtalo en un momento.', retry: true }
	return { text: e.message, retry: false }
}

function Frame({ children }: { children: ReactNode }) {
	return (
		<div className="mx-auto max-w-md sm:pt-6">
			<div className="card p-6 sm:p-8">{children}</div>
		</div>
	)
}

export function Claim() {
	useTitle('Vincular pantalla')
	const { code = '' } = useParams()
	const qc = useQueryClient()
	const navigate = useNavigate()
	const me = useMeQuery()
	const info = useQuery({
		queryKey: ['claim', code],
		queryFn: () => api.getClaim(code),
		retry: false,
		retryOnMount: false,
	})
	const [name, setName] = useState('')
	const link = useMutation({
		mutationFn: () => api.postClaim(code, name.trim() || undefined),
		onSuccess: async ({ display }) => {
			await qc.invalidateQueries({ queryKey: ['displays'] })
			navigate(`/displays/${display.deviceId}`, { replace: true })
		},
	})

	if (info.isPending || me.isPending) return <Loading text="Buscando tu pantalla…" />
	if (info.error) {
		const { text, retry } = explain(info.error)
		return (
			<Frame>
				<Head icon="alert" title="No podemos vincular esta pantalla" />
				<p role="alert" className="alert alert-warning mt-4">
					{text}
				</p>
				<div className="mt-6 flex flex-wrap gap-2">
					{retry && (
						<button type="button" className="btn btn-primary" onClick={() => info.refetch()}>
							Reintentar
						</button>
					)}
					<Link to="/displays" className={retry ? 'btn btn-secondary' : 'btn btn-primary'}>
						Ir a mis pantallas
					</Link>
				</div>
			</Frame>
		)
	}

	const c = info.data
	const here = encodeURIComponent(`/v/${code}`)
	const expired = Date.parse(c.expiresAt) <= Date.now()
	const id = (
		<p className="mt-4 rounded-lg border border-line bg-canvas py-3 text-center">
			<span className="block text-xs text-fg-subtle">La pantalla muestra este código</span>
			<span className="font-mono text-3xl font-semibold tracking-widest">{c.shortId}</span>
		</p>
	)

	if (!me.data)
		return (
			<Frame>
				<Head icon="screen" title="Vincula tu pantalla" />
				{id}
				<p className="mt-4 text-sm text-fg-muted">
					Para que la pantalla sea tuya necesitas una cuenta. Tardas un minuto y volverás aquí al terminar.
				</p>
				<div className="mt-6 grid gap-2">
					<Link to={`/register?next=${here}`} className="btn btn-primary">
						Crear cuenta
					</Link>
					<Link to={`/login?next=${here}`} className="btn btn-secondary">
						Ya tengo cuenta
					</Link>
				</div>
			</Frame>
		)

	const err = link.error && explain(link.error)
	const onSubmit = (e: FormEvent) => {
		e.preventDefault()
		link.mutate()
	}
	return (
		<Frame>
			<Head icon="screen" title={c.takeover ? 'Recupera tu pantalla' : 'Vincula tu pantalla'} />
			{id}
			{c.takeover && (
				<p className="alert alert-info mt-4">
					Esta pantalla ya estuvo vinculada a tu cuenta (se borró de fábrica). Al vincularla recuperas su nombre y sus
					datos.
				</p>
			)}
			{expired ? (
				<p role="alert" className="alert alert-warning mt-4">
					{EXPIRED}
				</p>
			) : (
				<form className="mt-5 space-y-4" onSubmit={onSubmit}>
					<label className="field">
						Nombre de la pantalla
						<input
							value={name}
							onChange={(e) => setName(e.target.value)}
							placeholder={c.displayName ?? `Pantalla ${c.shortId}`}
							maxLength={80}
							autoComplete="off"
							autoFocus
						/>
					</label>
					<small className="block">Por ejemplo «Cocina» o «Mostrador». Puedes cambiarlo cuando quieras.</small>
					{err && (
						<div role="alert" className="alert alert-error">
							<p>{err.text}</p>
							{link.error instanceof api.HttpError && link.error.status === 401 && (
								<Link className="link" to={`/login?next=${here}`}>
									Entrar de nuevo
								</Link>
							)}
						</div>
					)}
					<button className="btn btn-primary w-full" disabled={link.isPending} aria-busy={link.isPending}>
						Vincular
					</button>
				</form>
			)}
			<p className="mt-4 text-center text-sm text-fg-muted">
				Conectado como <strong className="font-medium text-fg">{me.data.username}</strong>
			</p>
		</Frame>
	)
}

function Head({ icon, title }: { icon: 'screen' | 'alert'; title: string }) {
	return (
		<div className="flex items-center gap-3">
			<span className="grid size-10 shrink-0 place-items-center rounded-lg border border-brand-line bg-brand-soft text-brand">
				<Icon name={icon} size={20} />
			</span>
			<h1 className="text-xl">{title}</h1>
		</div>
	)
}
