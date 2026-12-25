import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import type { Scope } from '@atekos/shared'
import * as api from '../api'
import { Loading } from '../components/ui'
import { SCOPE_TEXT } from '../scopes'

const GONE = 'La solicitud de autorización no existe o ha caducado. Vuelve a conectar desde tu IA.'
const message = (e: Error) => (e instanceof api.HttpError && e.status === 404 ? GONE : e.message)

// Consentimiento OAuth: GET /api/oauth/authorize guarda la petición y redirige aquí con ?req=<id>
export function Authorize() {
	const id = useSearchParams()[0].get('req')
	if (!id)
		return (
			<p role="alert" className="alert alert-error mx-auto max-w-md">
				{GONE}
			</p>
		)
	return <Consent id={id} />
}

function Consent({ id }: { id: string }) {
	const info = useQuery({ queryKey: ['oauth-request', id], queryFn: () => api.getOAuthRequest(id) })
	// null = sin tocar: todo lo pedido menos crear tokens
	const [picked, setPicked] = useState<Scope[] | null>(null)
	const chosen = picked ?? (info.data?.scopes ?? []).filter((s) => s !== 'displays:tokens')
	const decide = useMutation({
		mutationFn: (approve: boolean) => api.decideOAuthRequest(id, approve, approve ? chosen : undefined),
		onSuccess: ({ redirectTo }) => window.location.assign(redirectTo),
	})

	if (info.isPending) return <Loading />
	if (info.error)
		return (
			<p role="alert" className="alert alert-error mx-auto max-w-md">
				{message(info.error)}
			</p>
		)

	const { clientName, redirectHost, scopes } = info.data
	// Tras decidir siguen desactivados: la petición ya no vale y el navegador está saliendo
	const busy = decide.isPending || decide.isSuccess
	// Escribir incluye leer, y crear tokens necesita administrar pantallas: las casillas lo reflejan
	const toggle = (scope: Scope, on: boolean) => {
		let next = on ? [...chosen, scope] : chosen.filter((s) => s !== scope)
		if (on && scope === 'devices:write' && scopes.includes('devices:read')) next = [...next, 'devices:read']
		if (!on && scope === 'devices:read') next = next.filter((s) => s !== 'devices:write')
		if (!on && scope === 'displays:write') next = next.filter((s) => s !== 'displays:tokens')
		if (on && scope === 'displays:tokens') next = [...next, 'displays:write']
		setPicked([...new Set(next)])
	}
	return (
		<div className="card mx-auto max-w-md p-6 sm:mt-6 sm:p-8">
			<span
				className="grid size-12 place-items-center rounded-xl border border-line bg-subtle text-lg font-semibold text-fg"
				aria-hidden="true"
			>
				{[...clientName][0]?.toUpperCase()}
			</span>
			<h1 className="mt-4 text-xl">Autorizar a {clientName}</h1>
			<p className="mt-1 text-sm text-fg-muted">
				Quiere conectarse a tu cuenta de atekos para manejar tus pantallas. Elige qué le permites:
			</p>
			<ul aria-label="Permisos" className="mt-4 space-y-2.5 text-sm">
				{scopes.map((s) => (
					<li key={s}>
						<label className="check items-start">
							<input type="checkbox" checked={chosen.includes(s)} onChange={(e) => toggle(s, e.target.checked)} />
							{/* Uno desconocido se enseña tal cual en vez de ocultarlo */}
							{SCOPE_TEXT[s] ?? s}
						</label>
					</li>
				))}
			</ul>
			<p className="mt-5 text-sm text-fg-muted">
				Después volverás a <span className="mono">{redirectHost}</span>
			</p>
			<p className="alert alert-warning mt-4">
				<strong className="font-medium">Aprueba solo si tú acabas de iniciar esta conexión.</strong>
			</p>
			{decide.error && (
				<p role="alert" className="alert alert-error mt-4">
					{message(decide.error)}
				</p>
			)}
			<div className="mt-6 space-y-2">
				<button
					type="button"
					className="btn btn-primary w-full"
					disabled={busy || !chosen.length}
					onClick={() => decide.mutate(true)}
				>
					Permitir
				</button>
				<button type="button" className="btn btn-secondary w-full" disabled={busy} onClick={() => decide.mutate(false)}>
					Denegar
				</button>
			</div>
		</div>
	)
}
