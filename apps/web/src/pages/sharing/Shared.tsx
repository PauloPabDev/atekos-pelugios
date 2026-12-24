import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import type { Permission, SharedList, SharedView } from '@atekos/shared'
import type { ServerVars } from '@atekos/shared/v2'
import * as api from '../../api'
import { Antes, lastData } from '../../ui/Antes'
import { startGuide } from '../../ui/guia'
import { Hoja } from '../../ui/Hoja'
import { Icono } from '../../ui/Icono'
import { PaginaPantalla, screenTabs } from '../../ui/Pantalla'
import { permissionWords, Permisos } from '../../ui/Permisos'
import { useToast } from '../../components/Toasts'
import { Problems } from '../../components/Problems'
import { Loading } from '../../components/ui'
import { useTitle } from '../../hooks/useTitle'
import { NO_DEVICE } from '../community/common'
import { EXPLAIN } from '../display/common'
import { EnginePreview } from '../display/EnginePreview'
import { Eventos, preview, templateDocs, Variables } from '../screen/LiveData'
import { useAutoSend } from '../screen/useAutoSend'
import { Picker, type Choice } from '../screen/Picker'

export function Invitation({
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
		<section aria-label={`Invitación de ${i.owner}`} className="space-y-3 rounded-[14px] bg-surface p-6">
			<p>
				<strong>{i.owner}</strong> te invita a «{i.name}». Podrás {permissionWords(i.permissions)}.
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
					{deviceId && <Permisos value={permissions} onChange={setPermissions} />}
				</>
			)}
			<div className="flex flex-wrap gap-2">
				<button
					type="button"
					className="btn btn-primary"
					onClick={() =>
						run(async () => {
							await api.acceptShared(i.id, deviceId ? { deviceId, permissions } : undefined)
							startGuide(i.permissions.includes('plantillas'))
							void navigate(`/compartidas/${i.id}`)
						})
					}
				>
					Aceptar
				</button>
				<button type="button" className="btn btn-ghost" onClick={() => run(() => api.leaveShared(i.id))}>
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
function Screen({ view, vars }: { view: SharedView; vars?: ServerVars }) {
	const assets = useQuery({
		queryKey: ['shared-assets', view.id, view.rev],
		queryFn: () => api.getSharedAssets(view.id),
		staleTime: Infinity,
	})
	return (
		<>
			<EnginePreview
				deviceId={NO_DEVICE}
				template={view.template}
				vars={vars ?? view.vars}
				assets={NO_META}
				data={assets.data ?? NO_ASSETS}
				label={`Pantalla ${view.name}`}
			/>
			<Problems lines={api.errorLines(assets.error)} />
		</>
	)
}

function Linked({ id }: { id: string }) {
	const view = useShared(id)
	if (!view.data) return <Loading />
	return (
		<figure className="grid gap-2 text-center">
			<Screen view={view.data} />
			<figcaption>
				{view.data.name}, de {view.data.owner}
			</figcaption>
		</figure>
	)
}

type Tab = 'variables' | 'eventos' | 'compartir'

export function SharedPage({ tab = 'variables' }: { tab?: Tab }) {
	const { id = '' } = useParams()
	const view = useShared(id)
	useTitle(view.data?.name ?? 'Pantalla compartida')

	// al perder el acceso, lo último visto no se queda en la página
	if (view.error)
		return (
			<Problems
				lines={
					view.error instanceof api.HttpError && view.error.status === 404
						? ['Ya no tienes acceso a esta pantalla.']
						: api.errorLines(view.error)
				}
			/>
		)
	const v = view.data
	if (!v) return <Loading />
	// key: al cambiar la plantilla, los borradores de la anterior no se arrastran
	return <Guest key={`${v.id}:${v.rev}:${tab}`} view={v} tab={tab} />
}

function Guest({ view, tab }: { view: SharedView; tab: Tab }) {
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
	const may = (p: Permission) => view.permissions.includes(p)
	const last: Record<string, string> = {}
	for (const a of view.activity) if (a.action === 'envió el evento') last[a.detail] ??= a.at
	const base = `/compartidas/${view.id}`

	return (
		<PaginaPantalla
			name={view.name}
			online={view.online}
			note={<span>{view.isOwner ? 'Tu pantalla' : `De ${view.owner}`}</span>}
			preview={<Screen view={view} vars={vars} />}
			tabs={screenTabs(base)}
		>
			{tab === 'variables' && (
				<>
					<div className="fila">
						<h2 className="titulo">{view.template.ui?.title ?? view.template.id}</h2>
						{may('plantillas') && (
							<Link to={`${base}/plantillas`} className="btn btn-primary" data-guia-destino="plantilla">
								<Icono name="plantillas" />
								Cambiar plantilla
							</Link>
						)}
					</div>
					<Variables docs={docs} vars={view.vars} auto={auto} canData={may('datos')} />
					<small>{lastData(view.activity)}</small>
					{view.linked.map((l) => (
						<Linked key={l.id} id={l.id} />
					))}
				</>
			)}
			{tab === 'eventos' &&
				(may('mensajes') ? (
					<>
						<h2 className="sr-only">Eventos</h2>
						<Eventos
							docs={docs}
							online={view.online}
							canData={may('datos')}
							onEvent={(e) => event.mutate(e)}
							last={last}
						/>
						<p role="status" className="estado text-success empty:hidden">
							{event.isSuccess && 'Evento enviado'}
						</p>
						<Problems lines={api.errorLines(event.error, EXPLAIN)} />
					</>
				) : (
					<p>No tienes permiso para mandar eventos: pídeselo a {view.owner}.</p>
				))}
			{tab === 'compartir' && <SharedPeople view={view} />}
		</PaginaPantalla>
	)
}

/** «Compartir» visto por quien no es el dueño: de quién es, qué puede y cómo salir */
function SharedPeople({ view: v }: { view: SharedView }) {
	const navigate = useNavigate()
	const qc = useQueryClient()
	const [asking, setAsking] = useState(false)
	const leave = useMutation({
		mutationFn: () => api.leaveShared(v.id),
		onSuccess: async () => {
			await qc.invalidateQueries({ queryKey: ['shared'] })
			navigate('/displays')
		},
	})
	if (v.isOwner) return <p>Es tu pantalla.</p>
	return (
		<>
			<h2 className="sr-only">Compartir</h2>
			<ul className="filas">
				<li className="fila">
					<div>
						<span className="font-semibold wrap-anywhere">{v.owner}</span>
						<small className="block">Es suya. Solo esa persona puede invitar a alguien más.</small>
					</div>
				</li>
				<li className="fila">
					<div>
						<span className="font-semibold">Tú</span>
						<small className="block">Puedes {permissionWords(v.permissions)}</small>
					</div>
				</li>
			</ul>
			<button type="button" className="btn btn-danger justify-self-start" onClick={() => setAsking(true)}>
				Salir de esta pantalla
			</button>
			<Antes items={v.activity} />
			{asking && (
				<Hoja titulo={`¿Salir de ${v.name}?`} onClose={() => setAsking(false)}>
					<p>Para volver a entrar, {v.owner} tendrá que invitarte otra vez.</p>
					<Problems lines={api.errorLines(leave.error)} />
					<div className="flex flex-wrap gap-2">
						<button type="button" className="btn btn-danger" onClick={() => leave.mutate()}>
							Salir
						</button>
						<button type="button" className="btn btn-secondary" onClick={() => setAsking(false)}>
							Seguir en {v.name}
						</button>
					</div>
				</Hoja>
			)}
		</>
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
		return <p>No tienes permiso para cambiar la plantilla: pídeselo a {view.data.owner}.</p>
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

	const name = view.template.ui?.title ?? activeId
	return (
		<div className="grid gap-6">
			<h1>Cambiar plantilla</h1>
			<Picker
				groups={[
					{ title: 'De esta pantalla', items: onScreen },
					{ title: 'Mis plantillas', items: mine },
				]}
				current={{ name, template: view.template, vars: view.vars }}
				note={`También cambia para ${view.owner}. ${name} queda guardada.`}
				onPut={async (c) => {
					await qc.invalidateQueries({ queryKey: ['shared-view', view.id] })
					toast({ kind: 'success', text: `Ya está puesta: ${c.name}` })
					void navigate(`/compartidas/${view.id}`)
				}}
			/>
		</div>
	)
}
