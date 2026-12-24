import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import type { Permission, SharedList, SharedView } from '@atekos/shared'
import type { ServerVars } from '@atekos/shared/v2'
import * as api from '../../api'
import { Antes, lastSender } from '../../dicho/Antes'
import { Placa } from '../../dicho/Placa'
import { Problems } from '../../components/Problems'
import { EmptyState, Loading, PageHeader } from '../../components/ui'
import { useTitle } from '../../hooks/useTitle'
import { NO_DEVICE } from '../community/common'
import { EXPLAIN } from '../display/common'
import { EnginePreview } from '../display/EnginePreview'
import { colorOf, LiveData, preview, sendNote, templateDocs } from '../screen/LiveData'
import { ScreenPage } from '../screen/ScreenPage'
import { useAutoSend } from '../screen/useAutoSend'
import { Online } from '../Displays'
import { canDo, PermissionChecks, ScreenTabs } from './common'

export function SharedWithMe() {
	useTitle('Compartidas conmigo')
	const qc = useQueryClient()
	const list = useQuery({ queryKey: ['shared'], queryFn: api.listShared, refetchInterval: 5000 })
	const act = useMutation({
		mutationFn: (fn: () => Promise<void>) => fn(),
		onSuccess: () => qc.invalidateQueries({ queryKey: ['shared'] }),
	})
	const data = list.data

	return (
		<div className="space-y-4">
			<ScreenTabs />
			<PageHeader title="Compartidas conmigo" description="Pantallas de otras personas a las que te invitaron." />
			<Problems lines={[...api.errorLines(list.error), ...api.errorLines(act.error)]} />
			{list.isPending && <Loading />}
			{data?.invitations.map((i) => (
				<Invitation key={i.id} invitation={i} run={(fn) => act.mutate(fn)} />
			))}
			{data?.displays.length === 0 && data.invitations.length === 0 && (
				<EmptyState icon="screen" title="Nadie te ha compartido una pantalla">
					Pide que te inviten con tu nombre de usuario.
				</EmptyState>
			)}
			<ul className="card divide-y divide-line overflow-hidden empty:hidden" aria-label="Pantallas compartidas">
				{data?.displays.map((d) => (
					<li key={d.id} className="relative px-4 py-3 hover:bg-subtle">
						<Link to={`/compartidas/${d.id}`} className="font-medium text-fg after:absolute after:inset-0">
							{d.name}
						</Link>
						<p className="text-sm text-fg-muted">
							de {d.owner} · {d.paused ? 'acceso en pausa' : `puedes: ${canDo(d.permissions)}`}
						</p>
					</li>
				))}
			</ul>
			{!!data?.blocks.length && (
				<section className="card p-4 text-sm">
					<h2 className="mb-2">Personas bloqueadas</h2>
					<ul className="space-y-1">
						{data.blocks.map((b) => (
							<li key={b.userId} className="flex items-center justify-between gap-2">
								{b.username}
								<button
									type="button"
									className="btn btn-ghost"
									onClick={() => act.mutate(() => api.unblockUser(b.userId))}
								>
									Desbloquear
								</button>
							</li>
						))}
					</ul>
				</section>
			)}
		</div>
	)
}

function Invitation({
	invitation: i,
	run,
}: {
	invitation: SharedList['invitations'][number]
	run: (fn: () => Promise<void>) => void
}) {
	const displays = useQuery({ queryKey: ['displays'], queryFn: api.listDisplays, enabled: i.link })
	const screens = displays.data?.filter((d) => d.protocol === 2) ?? []
	const [deviceId, setDeviceId] = useState('')
	const [permissions, setPermissions] = useState<Permission[]>([])

	return (
		<section className="card space-y-3 p-4">
			<p className="text-sm">
				<strong>{i.owner}</strong> te invita a «{i.name}». Podrás: {canDo(i.permissions)}.
			</p>
			{i.link && screens.length > 0 && (
				<>
					<label className="field max-w-xs">
						{i.owner} pide ver también una pantalla tuya
						<select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
							<option value="">No vincular ninguna</option>
							{screens.map((d) => (
								<option key={d.deviceId} value={d.deviceId}>
									{d.name}
								</option>
							))}
						</select>
					</label>
					{deviceId && <PermissionChecks value={permissions} onChange={setPermissions} />}
				</>
			)}
			<div className="flex flex-wrap gap-2">
				<button
					type="button"
					className="btn btn-primary"
					onClick={() => run(() => api.acceptShared(i.id, deviceId ? { deviceId, permissions } : undefined))}
				>
					Aceptar
				</button>
				<button type="button" className="btn btn-secondary" onClick={() => run(() => api.leaveShared(i.id))}>
					Rechazar
				</button>
				<button type="button" className="btn btn-ghost" onClick={() => run(() => api.blockUser(i.owner))}>
					Bloquear a {i.owner}
				</button>
			</div>
		</section>
	)
}

const NO_META: api.AssetMeta[] = []
const NO_ASSETS = {}

const useShared = (id: string) =>
	useQuery({ queryKey: ['shared-view', id], queryFn: () => api.getShared(id), refetchInterval: 5000, retry: false })

// La pantalla tal como se ve: simulada con su plantilla y sus datos
function Screen({ view, vars, note }: { view: SharedView; vars?: ServerVars; note?: string | undefined }) {
	const assets = useQuery({
		queryKey: ['shared-assets', view.id, view.rev],
		queryFn: () => api.getSharedAssets(view.id),
		staleTime: Infinity,
	})
	return (
		<figure className="space-y-2">
			<figcaption className="flex flex-wrap items-center justify-center gap-2 text-sm">
				<strong>{view.name}</strong> de {view.owner} <Online online={view.online} />
			</figcaption>
			<Placa online={view.online} note={note} last={lastSender(view.activity)}>
				<EnginePreview
					deviceId={NO_DEVICE}
					template={view.template}
					vars={vars ?? view.vars}
					assets={NO_META}
					data={assets.data ?? NO_ASSETS}
					label={`Pantalla ${view.name}`}
				/>
			</Placa>
			<Problems lines={api.errorLines(assets.error)} />
		</figure>
	)
}

function Linked({ id }: { id: string }) {
	const view = useShared(id)
	return view.data ? <Screen view={view.data} /> : <Loading />
}

export function SharedPage() {
	const { id = '' } = useParams()
	const navigate = useNavigate()
	const qc = useQueryClient()
	const view = useShared(id)
	useTitle(view.data?.name ?? 'Compartidas conmigo')
	const act = useMutation({
		mutationFn: (fn: () => Promise<void>) => fn(),
		onSuccess: () => qc.invalidateQueries({ queryKey: ['shared-view', id] }),
	})
	const leave = useMutation({
		mutationFn: () => api.leaveShared(id),
		onSuccess: async () => {
			await qc.invalidateQueries({ queryKey: ['shared'] })
			navigate('/compartidas')
		},
	})
	const v = view.data

	// al perder el acceso, lo último visto no se queda en la página
	if (view.error)
		return (
			<div className="space-y-4">
				<ScreenTabs />
				<Problems
					lines={
						view.error instanceof api.HttpError && view.error.status === 404
							? ['Ya no tienes acceso a esta pantalla.']
							: api.errorLines(view.error)
					}
				/>
			</div>
		)
	if (!v) return <Loading />
	const run = (fn: () => Promise<void>) => act.mutate(fn)

	return (
		<div className="space-y-4">
			<ScreenTabs />
			<PageHeader
				title={v.name}
				description={v.isOwner ? 'Tu pantalla.' : `De ${v.owner}. Puedes: ${canDo(v.permissions)}.`}
				actions={
					!v.isOwner && (
						<button type="button" className="btn btn-ghost" onClick={() => leave.mutate()}>
							Salir
						</button>
					)
				}
			/>
			<Problems lines={api.errorLines(act.error)} />
			{/* key: al cambiar la plantilla, los borradores de la anterior no se arrastran */}
			<Home key={`${v.id}:${v.rev}`} view={v} run={run} />
		</div>
	)
}

type Actions = { view: SharedView; run: (fn: () => Promise<void>) => void }

function Home({ view, run }: Actions) {
	const qc = useQueryClient()
	const docs = useMemo(() => templateDocs(view.template), [view.template])
	const refresh = () => qc.invalidateQueries({ queryKey: ['shared-view', view.id] })
	const auto = useAutoSend({
		online: view.online,
		send: (v) => api.sharedVars(view.id, v),
		state: () => api.getSharedState(view.id),
		refresh,
	})
	const event = useMutation({
		mutationFn: (e: { name: string; v?: Record<string, unknown> }) => api.sharedEvent(view.id, e),
		onSuccess: refresh,
	})
	const vars = useMemo(
		() => ({ ...view.vars, ...preview(docs, auto.drafts) }) as ServerVars,
		[view.vars, docs, auto.drafts],
	)

	return (
		<ScreenPage
			color={colorOf(docs, vars)}
			screen={<Screen view={view} vars={vars} note={sendNote(auto.status)} />}
			data={
				<>
					<LiveData
						docs={docs}
						frase={view.template.ui?.frase}
						vars={view.vars}
						online={view.online}
						auto={auto}
						canData={view.permissions.includes('datos')}
						{...(view.permissions.includes('mensajes') && {
							onEvent: (e: { name: string; v?: Record<string, unknown> }) => event.mutate(e),
						})}
					/>
					<div className="mt-3 empty:hidden">
						<p role="status" className="text-sm font-medium text-success-fg empty:hidden">
							{event.isSuccess && '✓ Evento enviado'}
						</p>
						<Problems lines={api.errorLines(event.error, EXPLAIN)} />
					</div>
				</>
			}
			controls={view.linked.map((l) => (
				<Linked key={l.id} id={l.id} />
			))}
			extra={
				<>
					{view.permissions.includes('plantillas') && <Templates view={view} run={run} />}
					<Antes items={view.activity} />
				</>
			}
		/>
	)
}

function Templates({ view, run }: Actions) {
	const library = useQuery({ queryKey: ['library'], queryFn: api.listLibrary })
	return (
		<section className="card flex flex-wrap items-end gap-3 p-4">
			<label className="field">
				Plantilla de esta pantalla
				<select
					value={view.template.id}
					onChange={(e) => run(() => api.sharedTemplate(view.id, { templateId: e.target.value }))}
				>
					{view.templates.map((t) => (
						<option key={t.id} value={t.id}>
							{t.id}
						</option>
					))}
				</select>
			</label>
			<label className="field">
				Enviar una de mi biblioteca
				<select value="" onChange={(e) => run(() => api.sharedTemplate(view.id, { libraryId: e.target.value }))}>
					<option value="" disabled>
						Elegir…
					</option>
					{library.data?.map((t) => (
						<option key={t.id} value={t.id}>
							{t.title}
						</option>
					))}
				</select>
			</label>
		</section>
	)
}
