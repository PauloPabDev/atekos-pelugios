import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import type { Permission, SharedList, SharedView } from '@atekos/shared'
import type { ServerVars } from '@atekos/shared/v2'
import * as api from '../../api'
import { Antes, lastSender } from '../../dicho/Antes'
import { Guia, startGuide } from '../../dicho/Guia'
import { permissionWords } from '../../dicho/Permisos'
import { Placa } from '../../dicho/Placa'
import { useToast } from '../../components/Toasts'
import { Problems } from '../../components/Problems'
import { EmptyState, Loading, PageHeader } from '../../components/ui'
import { useTitle } from '../../hooks/useTitle'
import { NO_DEVICE } from '../community/common'
import { EXPLAIN } from '../display/common'
import { EnginePreview } from '../display/EnginePreview'
import { colorOf, LiveData, preview, sendNote, templateDocs } from '../screen/LiveData'
import { ScreenPage } from '../screen/ScreenPage'
import { useAutoSend } from '../screen/useAutoSend'
import { Picker, type Choice } from '../screen/Picker'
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
	const navigate = useNavigate()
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
					onClick={() =>
						run(async () => {
							await api.acceptShared(i.id, deviceId ? { deviceId, permissions } : undefined)
							startGuide()
							void navigate(`/compartidas/${i.id}`)
						})
					}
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
function Screen({
	view,
	vars,
	note,
	caption = true,
}: {
	view: SharedView
	vars?: ServerVars
	note?: string | undefined
	/** la principal no lo lleva: la página ya dice cuál es */
	caption?: boolean
}) {
	const assets = useQuery({
		queryKey: ['shared-assets', view.id, view.rev],
		queryFn: () => api.getSharedAssets(view.id),
		staleTime: Infinity,
	})
	return (
		<figure className="space-y-2">
			{caption && (
				<figcaption className="flex flex-wrap items-center justify-center gap-2 text-sm">
					<strong>{view.name}</strong> de {view.owner} <Online online={view.online} />
				</figcaption>
			)}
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
	const view = useShared(id)
	useTitle(view.data?.name ?? 'Compartidas conmigo')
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

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-baseline gap-x-3">
				<h1 className="text-lg wrap-anywhere">{v.name}</h1>
				<p className="text-sm">{v.isOwner ? 'Tu pantalla.' : `De ${v.owner}.`}</p>
			</div>
			{/* key: al cambiar la plantilla, los borradores de la anterior no se arrastran */}
			<Home key={`${v.id}:${v.rev}`} view={v} />
			<Guia templates={v.permissions.includes('plantillas')} />
		</div>
	)
}

function Home({ view }: { view: SharedView }) {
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
			screen={<Screen view={view} vars={vars} note={sendNote(auto.status)} caption={false} />}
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
					<Antes items={view.activity} />
				</>
			}
		/>
	)
}

/** «Compartir» visto por quien no es el dueño: de quién es, qué puede y cómo salir */
export function SharedPeople() {
	const { id = '' } = useParams()
	const navigate = useNavigate()
	const qc = useQueryClient()
	const view = useShared(id)
	useTitle('Compartir', view.data?.name)
	const leave = useMutation({
		mutationFn: () => api.leaveShared(id),
		onSuccess: async () => {
			await qc.invalidateQueries({ queryKey: ['shared'] })
			navigate('/compartidas')
		},
	})
	if (view.error) return <Problems lines={api.errorLines(view.error)} />
	const v = view.data
	if (!v) return <Loading />
	if (v.isOwner) return <p className="media">Es tu pantalla.</p>
	return (
		<div className="space-y-4">
			<h1 className="sr-only">Quién la usa</h1>
			<p className="frase">Es de {v.owner} y la usas tú.</p>
			<p className="media">Puedes {permissionWords(v.permissions)}.</p>
			<p className="text-fg-muted">Solo {v.owner} puede invitar a alguien más.</p>
			<Problems lines={api.errorLines(leave.error)} />
			<button type="button" className="btn btn-secondary" onClick={() => leave.mutate()}>
				Salir de esta pantalla
			</button>
		</div>
	)
}

/** «Plantillas» de una pantalla compartida: las que el dueño ya tiene en ella y las mías */
export function SharedTemplates() {
	const { id = '' } = useParams()
	const view = useShared(id)
	useTitle('Plantillas', view.data?.name)
	if (view.error) return <Problems lines={api.errorLines(view.error)} />
	if (!view.data) return <Loading />
	if (!view.data.permissions.includes('plantillas'))
		return <p className="media">No tienes permiso para cambiar la plantilla: pídeselo a {view.data.owner}.</p>
	return <SharedPicker view={view.data} />
}

function SharedPicker({ view }: { view: SharedView }) {
	const qc = useQueryClient()
	const navigate = useNavigate()
	const toast = useToast()
	const library = useQuery({ queryKey: ['library'], queryFn: api.listLibrary, retry: false })
	const activeId = view.template.id
	const onScreen: Choice[] = view.templates
		.filter((t) => t.enabled !== false || t.id === activeId)
		.map((t) => ({
			key: t.id,
			name: t.id === activeId ? (view.template.ui?.title ?? t.id) : t.id,
			template: t.id === activeId ? view.template : undefined,
			current: t.id === activeId,
			put: () => api.sharedTemplate(view.id, { templateId: t.id }),
		}))
	const have = new Set(view.templates.map((t) => t.id))
	const mine: Choice[] = (library.data ?? [])
		.filter((i) => !have.has(i.template.id))
		.map((i) => ({
			key: `biblioteca:${i.id}`,
			name: i.title,
			desc: i.template.ui?.desc,
			template: i.template,
			put: () => api.sharedTemplate(view.id, { libraryId: i.id }),
		}))

	return (
		<Picker
			placa={(tried) =>
				tried?.template ? (
					<Placa online={view.online} note="Todavía no está puesta">
						<EnginePreview
							deviceId={NO_DEVICE}
							template={tried.template}
							vars={{}}
							assets={NO_META}
							zoom={2}
							label={`Probando ${tried.name}`}
						/>
					</Placa>
				) : (
					<Screen view={view} />
				)
			}
			groups={[
				{ title: 'Las que ya están aquí', items: onScreen },
				{ title: 'Mis plantillas', items: mine },
			]}
			current={{ template: view.template, vars: view.vars }}
			replaces={{
				name: view.template.ui?.title ?? activeId,
				who: view.activity.find((a) => a.action === 'cambió la plantilla')?.who,
			}}
			onPut={async (c) => {
				await qc.invalidateQueries({ queryKey: ['shared-view', view.id] })
				toast({ kind: 'success', text: `Ya está puesta: ${c.name}` })
				void navigate(`/compartidas/${view.id}`)
			}}
		/>
	)
}
