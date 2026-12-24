import { useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as api from '../api'
import { Icon } from '../components/Icon'
import { EmptyState, Loading } from '../components/ui'
import { Icono } from '../ui/Icono'
import { Revoke, Row, RowError, when } from './Tokens'

// Texto para pegar en la IA, con su botón
export function Copy({ label, text }: { label: string; text: string }) {
	const [state, setState] = useState<'idle' | 'ok' | 'error'>('idle')
	// navigator.clipboard no existe fuera de HTTPS/localhost
	const copy = () =>
		Promise.resolve()
			.then(() => navigator.clipboard.writeText(text))
			.then(
				() => setState('ok'),
				() => setState('error'),
			)
	return (
		<div className="flex flex-wrap items-start gap-2">
			<code className="min-w-0 flex-1 rounded-md border border-line bg-subtle px-3 py-2 font-mono text-sm break-all whitespace-pre-wrap select-all">
				{text}
			</code>
			<button type="button" className="btn btn-secondary" aria-label={`Copiar ${label}`} onClick={copy}>
				<Icon name="copy" size={16} />
				Copiar
			</button>
			<span role="status" className="basis-full text-sm text-fg-muted">
				{state === 'ok' ? 'Copiado.' : state === 'error' ? 'No se pudo copiar: selecciónalo a mano.' : ''}
			</span>
		</div>
	)
}

function Client({ name, open, children }: { name: string; open?: boolean; children: ReactNode }) {
	return (
		<details className="card py-2" open={open}>
			<summary className="cursor-pointer font-medium">{name}</summary>
			<div className="mt-2 space-y-3 pb-2 text-sm">{children}</div>
		</details>
	)
}

// Con quién se maneja la pantalla; cada opción abre solo sus pasos (?con= la deja en la dirección)
const WITH = [
	{ id: 'chatgpt', name: 'ChatGPT', note: 'En la web, no en el celular' },
	{ id: 'claude', name: 'Claude', note: 'En la web o en el celular' },
	{ id: 'otro', name: 'Otro agente', note: 'Cualquiera que acepte MCP' },
	{ id: 'n8n', name: 'n8n o un programa', note: 'Con un token' },
] as const

export function Connect() {
	const qc = useQueryClient()
	const [params, setParams] = useSearchParams()
	const chosen = WITH.find((w) => w.id === params.get('con'))
	const grants = useQuery({ queryKey: ['oauth-grants'], queryFn: api.listOAuthGrants })
	const revoke = useMutation({
		mutationFn: api.revokeOAuthGrant,
		onSuccess: () => qc.invalidateQueries({ queryKey: ['oauth-grants'] }),
	})

	return (
		<div className="mx-auto max-w-2xl space-y-10">
			{chosen ? (
				<section className="space-y-6" aria-labelledby="con">
					<div>
						<button type="button" className="enlace" onClick={() => setParams({})}>
							<Icono name="volver" />
							Elegir otra
						</button>
						<h1 id="con">Conectar {chosen.name}</h1>
					</div>
					{chosen.id === 'n8n' ? <WithToken /> : <WithAgent id={chosen.id} />}
				</section>
			) : (
				<section aria-labelledby="quiero" className="space-y-6">
					<h1 id="quiero">Conectar una IA</h1>
					<ul className="filas">
						{WITH.map((w) => (
							<li key={w.id} className="fila">
								<div>
									<span className="font-semibold">{w.name}</span>
									<small className="block">{w.note}</small>
								</div>
								<button
									type="button"
									className="btn btn-secondary"
									aria-label={`Conectar ${w.name}`}
									onClick={() => setParams({ con: w.id })}
								>
									Conectar
								</button>
							</li>
						))}
					</ul>
				</section>
			)}

			<section className="space-y-3">
				<h2>Ya tienen permiso</h2>
				<p className="text-sm text-fg-muted">
					Lo que le permitas a una IA vale para todas tus pantallas, también las futuras. Para cambiar lo que puede
					hacer, desconéctala y vuelve a conectarla.
				</p>
				{grants.isPending && <Loading />}
				{grants.error && (
					<p role="alert" className="alert alert-error">
						{grants.error.message}
					</p>
				)}
				{grants.data?.length === 0 && (
					<EmptyState icon="bot" title="Ninguna app conectada.">
						Cuando le des permiso a una IA, aparecerá aquí.
					</EmptyState>
				)}
				<ul className={grants.data?.length ? 'card divide-y divide-line' : undefined} aria-label="Apps conectadas">
					{grants.data?.map((g) => (
						<Row
							key={g.id}
							title={g.clientName}
							scopes={g.scopes}
							meta={[
								['Creada', when(g.createdAt)],
								['Último uso', when(g.lastUsedAt)],
							]}
						>
							<Revoke
								name={g.clientName}
								note="Las claves de acceso que haya creado siguen activas: revócalas en «Claves de acceso»."
								busy={revoke.isPending && revoke.variables === g.id}
								onConfirm={() => revoke.mutate(g.id)}
							/>
							{revoke.error && revoke.variables === g.id && <RowError error={revoke.error} />}
						</Row>
					))}
				</ul>
			</section>
		</div>
	)
}

// n8n, scripts: un token por pantalla (datos y eventos) o una clave de acceso general
function WithToken() {
	const displays = useQuery({ queryKey: ['displays'], queryFn: api.listDisplays })
	const mine = displays.data?.filter((d) => d.protocol === 2) ?? []
	return (
		<div className="space-y-4">
			<p>
				Con un token de una sola pantalla se le cambian los datos y se le mandan eventos, sin ver nada más. Ahí están
				también el flujo de n8n y el curl.
			</p>
			{displays.isPending && <Loading />}
			{mine.length > 0 && (
				<ul aria-label="Token por pantalla" className="filas">
					{mine.map((d) => (
						<li key={d.id} className="fila">
							<div>
								<span className="font-semibold">{d.name}</span>
								<small className="block">Token, n8n y curl</small>
							</div>
							<Link
								className="btn btn-secondary"
								to={`/displays/${d.deviceId}/automatizar`}
								aria-label={`Abrir ${d.name}`}
							>
								Abrir
							</Link>
						</li>
					))}
				</ul>
			)}
			<p className="text-sm text-fg-muted">
				Para un programa que administre varias pantallas, usa las{' '}
				<Link className="link" to="/tokens">
					claves de acceso
				</Link>
				.
			</p>
		</div>
	)
}

// ChatGPT, Claude u otro agente MCP: la dirección, los pasos de ese cliente y una frase para probar
function WithAgent({ id }: { id: 'chatgpt' | 'claude' | 'otro' }) {
	const url = `${location.origin}/api/v1/mcp`
	// Formatos de instalación de cada editor: Cursor en base64, VS Code en JSON codificado
	const cursor = `cursor://anysphere.cursor-deeplink/mcp/install?name=atekos&config=${encodeURIComponent(btoa(JSON.stringify({ url })))}`
	const vscode = `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: 'atekos', type: 'http', url }))}`

	return (
		<>
			<p>No hace falta ninguna clave: copias una dirección, inicias sesión y eliges qué le permites.</p>
			<section className="space-y-3">
				<h2>1. Copia la dirección</h2>
				<p className="text-sm text-fg-muted">
					Es la dirección de conexión (MCP) con la que tu IA encuentra tus pantallas.
				</p>
				<Copy label="la dirección" text={url} />
				{location.protocol !== 'https:' && (
					<p className="alert alert-warning">
						Las IA en la nube (ChatGPT, claude.ai) necesitan una dirección pública con https. Esta solo vale en tu
						equipo.
					</p>
				)}
			</section>

			<section className="space-y-3">
				<h2>2. Añádela en tu IA</h2>
				{id === 'chatgpt' && (
					<Client name="ChatGPT" open>
						<ol className="list-decimal space-y-1 pl-5">
							<li>
								Abre{' '}
								<a className="underline" href="https://chatgpt.com/plugins" target="_blank" rel="noreferrer">
									Plugins
								</a>{' '}
								(en versiones anteriores: Ajustes → Conectores → Avanzado → Modo desarrollador).
							</li>
							<li>Crea un servidor MCP personalizado, pega la dirección y elige autenticación OAuth.</li>
							<li>Autoriza en la pantalla de Atekos y actívalo en la conversación.</li>
						</ol>
						<p className="text-fg-muted">
							Los nombres de los menús cambian, y según tu plan ChatGPT puede permitir solo leer, sin modificar nada.
						</p>
					</Client>
				)}
				{id === 'claude' && (
					<>
						<Client name="Claude (web y escritorio)" open>
							<ol className="list-decimal space-y-1 pl-5">
								<li>
									Abre{' '}
									<a
										className="underline"
										href="https://claude.ai/settings/connectors"
										target="_blank"
										rel="noreferrer"
									>
										Ajustes → Conectores
									</a>{' '}
									y pulsa «Añadir conector personalizado».
								</li>
								<li>Nombre «Atekos», pega la dirección y pulsa «Añadir».</li>
								<li>Pulsa «Conectar»: se abre Atekos para que elijas los permisos.</li>
							</ol>
						</Client>
						<Client name="Claude Code">
							<Copy
								label="el comando de Claude Code"
								text={`claude mcp add --transport http --scope user atekos ${url}`}
							/>
							<p>
								Después, dentro de Claude Code: <code className="mono">/mcp</code> → atekos → Authenticate.
							</p>
						</Client>
					</>
				)}
				{id === 'otro' && (
					<>
						<Client name="Codex" open>
							<Copy label="los comandos de Codex" text={`codex mcp add atekos --url ${url}\ncodex mcp login atekos`} />
						</Client>
						<Client name="Cursor">
							<a className="btn btn-primary" href={cursor}>
								Instalar en Cursor
							</a>
							<p>
								O pégalo en <code className="mono">~/.cursor/mcp.json</code>:
							</p>
							<Copy label="la configuración de Cursor" text={JSON.stringify({ mcpServers: { atekos: { url } } })} />
						</Client>
						<Client name="VS Code">
							<a className="btn btn-primary" href={vscode}>
								Instalar en VS Code
							</a>
						</Client>
						<Client name="Otra app compatible con MCP">
							<p>
								Añade un servidor remoto («Streamable HTTP») con la dirección de arriba y autenticación OAuth. Las
								claves que empiezan por <code className="mono">dmt_</code> no sirven aquí.
							</p>
						</Client>
					</>
				)}
			</section>

			<section className="space-y-3">
				<h2>3. Pruébalo</h2>
				<p className="text-sm text-fg-muted">
					Abre una conversación nueva y pégale esto. Si ya la tenías conectada y no ve lo nuevo, desconéctala y vuelve a
					conectarla.
				</p>
				<Copy
					label="el mensaje de prueba"
					text="Lee las skills de Atekos, lista mis pantallas y enséñame la vista previa de un diseño antes de enviarlo."
				/>
			</section>
		</>
	)
}
