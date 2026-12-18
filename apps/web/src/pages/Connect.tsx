import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as api from '../api'
import { AiTabs } from '../components/AiTabs'
import { Icon } from '../components/Icon'
import { EmptyState, Loading, PageHeader } from '../components/ui'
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
		<details className="card p-4" open={open}>
			<summary className="cursor-pointer font-medium">{name}</summary>
			<div className="mt-3 space-y-3 text-sm">{children}</div>
		</details>
	)
}

export function Connect() {
	const qc = useQueryClient()
	const grants = useQuery({ queryKey: ['oauth-grants'], queryFn: api.listOAuthGrants })
	const revoke = useMutation({
		mutationFn: api.revokeOAuthGrant,
		onSuccess: () => qc.invalidateQueries({ queryKey: ['oauth-grants'] }),
	})
	const url = `${location.origin}/api/v1/mcp`
	// Formatos de instalación de cada editor: Cursor en base64, VS Code en JSON codificado
	const cursor = `cursor://anysphere.cursor-deeplink/mcp/install?name=atekos&config=${encodeURIComponent(btoa(JSON.stringify({ url })))}`
	const vscode = `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: 'atekos', type: 'http', url }))}`

	return (
		<>
			<AiTabs />
			<PageHeader
				title="Conectar una IA"
				description="Deja que ChatGPT, Claude u otra IA diseñe y cambie lo que muestran tus pantallas, hablándole. No hace falta ninguna clave: copias una dirección, inicias sesión y eliges qué le permites."
			/>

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

			<section className="mt-8 space-y-3">
				<h2>2. Añádela en tu IA</h2>
				<Client name="Claude (web y escritorio)" open>
					<ol className="list-decimal space-y-1 pl-5">
						<li>
							Abre{' '}
							<a className="underline" href="https://claude.ai/settings/connectors" target="_blank" rel="noreferrer">
								Ajustes → Conectores
							</a>{' '}
							y pulsa «Añadir conector personalizado».
						</li>
						<li>Nombre «Atekos», pega la dirección y pulsa «Añadir».</li>
						<li>Pulsa «Conectar»: se abre Atekos para que elijas los permisos.</li>
					</ol>
				</Client>
				<Client name="ChatGPT">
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
				<Client name="Claude Code">
					<Copy label="el comando de Claude Code" text={`claude mcp add --transport http --scope user atekos ${url}`} />
					<p>
						Después, dentro de Claude Code: <code className="mono">/mcp</code> → atekos → Authenticate.
					</p>
				</Client>
				<Client name="Codex">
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
						Añade un servidor remoto («Streamable HTTP») con la dirección de arriba y autenticación OAuth. Las claves
						que empiezan por <code className="mono">dmt_</code> no sirven aquí.
					</p>
				</Client>
			</section>

			<section className="mt-8 space-y-3">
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

			<section className="mt-10 space-y-3">
				<h2>IAs conectadas</h2>
				<p className="text-sm text-fg-muted">
					Para cambiar lo que puede hacer una, desconéctala y vuelve a conectarla.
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
		</>
	)
}
