import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { automationKit, sceneInputs, type CreatedApiToken } from '@atekos/shared'
import * as api from '../../api'
import { Icon } from '../../components/Icon'
import { Problems } from '../../components/Problems'
import { Copy } from '../Connect'
import { Revoke, when } from '../Tokens'
import type { D } from './DisplayLayout'

// «Automatizar»: un token que solo sirve para esta pantalla (datos y eventos), y lo necesario para usarlo
// desde n8n, un script u otra IA. El token se ve una vez y solo va en el curl; n8n y la IA no lo llevan.
export function AutomateTab({ d }: { d: D }) {
	const qc = useQueryClient()
	const [fresh, setFresh] = useState<CreatedApiToken | null>(null)
	const tokens = useQuery({ queryKey: ['tokens'], queryFn: api.listTokens })
	const mine = tokens.data?.filter((t) => t.displayIds?.includes(d.id)) ?? []
	const create = useMutation({
		mutationFn: () => api.createScreenToken(d.id, `Automatizar · ${d.name}`.slice(0, 80)),
		onSuccess: (t) => {
			setFresh(t)
			void qc.invalidateQueries({ queryKey: ['tokens'] })
		},
	})
	const revoke = useMutation({
		mutationFn: api.revokeToken,
		onSuccess: () => qc.invalidateQueries({ queryKey: ['tokens'] }),
	})

	const inputs = useMemo(() => sceneInputs(d.template), [d.template])
	const kit = automationKit(
		{ baseUrl: window.location.origin, display: d.deviceId, name: d.name, ...inputs },
		fresh?.token,
	)
	const flow = JSON.stringify(kit.n8nFlow, null, 2)
	const download = () => {
		const a = document.createElement('a')
		a.href = URL.createObjectURL(new Blob([flow], { type: 'application/json' }))
		a.download = `atekos-${d.deviceId}.json`
		a.click()
		URL.revokeObjectURL(a.href)
	}

	return (
		<div className="space-y-6">
			<section aria-labelledby="auto" className="card space-y-3 p-4 sm:p-5">
				<h2 id="auto">Mándale datos desde otro sitio</h2>
				<p className="text-sm text-fg-muted">
					Con un token de esta pantalla, n8n, un script u otra IA pueden cambiar sus datos y mandarle eventos. No sirve
					para nada más: ni ver tus otras pantallas, ni cambiar la plantilla, ni borrar.
				</p>
				{fresh ? (
					<div className="space-y-2 rounded-md border border-amber-400 bg-amber-50 p-3 dark:bg-amber-950/30">
						<p className="text-sm font-medium">Tu token. Se ve solo esta vez.</p>
						<Copy label="el token" text={fresh.token} />
						<p className="text-sm text-fg-muted">
							Guárdalo en n8n (credencial Header Auth) o en la variable ATEKOS_TOKEN de tu script. No lo pegues en un
							chat: si se pierde, revócalo y crea otro.
						</p>
					</div>
				) : (
					<button type="button" className="btn btn-primary" disabled={create.isPending} onClick={() => create.mutate()}>
						<Icon name="key" size={16} />
						Crear token
					</button>
				)}
				<Problems lines={api.errorLines(create.error)} />
			</section>

			<section aria-labelledby="como" className="space-y-3">
				<h2 id="como">Cómo usarlo</h2>
				<details className="card p-4" open>
					<summary className="cursor-pointer font-medium">n8n</summary>
					<ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">
						<li>
							En n8n, crea una credencial <strong>Header Auth</strong> llamada «{kit.n8nCredential.name}». Name:{' '}
							<code>Authorization</code>. Value: <code>Bearer</code>, un espacio y tu token.
						</li>
						<li>Importa este flujo (Workflows → Import from file) y cambia los datos del nodo a lo que quieras.</li>
					</ol>
					<div className="mt-3 flex flex-wrap gap-2">
						<button type="button" className="btn btn-secondary" onClick={download}>
							Descargar flujo
						</button>
					</div>
					<div className="mt-3">
						<Copy label="el flujo de n8n" text={flow} />
					</div>
				</details>
				<details className="card p-4">
					<summary className="cursor-pointer font-medium">Para otra IA</summary>
					<p className="mt-3 text-sm text-fg-muted">
						Pégale esto a la IA que vaya a programarlo. No lleva el token: le pide que lo lea de ATEKOS_TOKEN.
					</p>
					<div className="mt-3">
						<Copy label="las instrucciones para la IA" text={kit.aiPrompt} />
					</div>
				</details>
				<details className="card p-4">
					<summary className="cursor-pointer font-medium">curl</summary>
					<div className="mt-3 space-y-3">
						<Copy label="el curl de datos" text={kit.curl} />
						{kit.curlEvent && <Copy label="el curl de eventos" text={kit.curlEvent} />}
					</div>
				</details>
			</section>

			{mine.length > 0 && (
				<section aria-labelledby="tokens-pantalla" className="card p-4">
					<h2 id="tokens-pantalla">Tokens de esta pantalla</h2>
					<ul className="mt-2 divide-y divide-line">
						{mine.map((t) => (
							<li key={t.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
								<span className="min-w-0 flex-1">
									<span className="font-medium">{t.name}</span> · <code>{t.prefix}…</code> ·{' '}
									{t.lastUsedAt ? <>usado {when(t.lastUsedAt)}</> : 'sin usar'}
								</span>
								<Revoke name={t.name} busy={revoke.isPending} onConfirm={() => revoke.mutate(t.id)} />
							</li>
						))}
					</ul>
					<Problems lines={api.errorLines(revoke.error)} />
				</section>
			)}
		</div>
	)
}
