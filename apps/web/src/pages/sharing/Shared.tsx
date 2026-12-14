import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import type { Permission, SharedList, SharedView } from '@atekos/shared'
import type { Scalar } from '@atekos/shared/v2'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { EmptyState, Loading, PageHeader } from '../../components/ui'
import { useTitle } from '../../hooks/useTitle'
import { NO_DEVICE } from '../community/common'
import { EnginePreview } from '../display/EnginePreview'
import { capabilities } from '../display/studio/control'
import { Online } from '../Displays'
import { ActivityList, canDo, PermissionChecks, ScreenTabs } from './common'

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
	useQuery({ queryKey: ['shared-view', id], queryFn: () => api.getShared(id), refetchInterval: 3000, retry: false })

// La pantalla tal como se ve: simulada con su plantilla y sus datos
function Screen({ view }: { view: SharedView }) {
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
			<EnginePreview
				deviceId={NO_DEVICE}
				template={view.template}
				vars={view.vars}
				assets={NO_META}
				data={assets.data ?? NO_ASSETS}
				label={`Pantalla ${view.name}`}
			/>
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
			<div className={v.linked.length ? 'grid gap-4 md:grid-cols-2' : ''}>
				<Screen view={v} />
				{v.linked.map((l) => (
					<Linked key={l.id} id={l.id} />
				))}
			</div>
			<Problems lines={api.errorLines(act.error)} />
			{v.permissions.includes('mensajes') && <Events view={v} run={run} />}
			{v.permissions.includes('datos') && <Data key={v.rev} view={v} run={run} />}
			{v.permissions.includes('plantillas') && <Templates view={v} run={run} />}
			<ActivityList items={v.activity} />
		</div>
	)
}

type Actions = { view: SharedView; run: (fn: () => Promise<void>) => void }

function Events({ view, run }: Actions) {
	const { events } = capabilities(view.template)
	return (
		<section className="card space-y-2 p-4">
			<h2>Enviar un evento</h2>
			<div className="flex flex-wrap gap-2">
				{events.map((name) => (
					<button
						key={name}
						type="button"
						className="btn btn-secondary"
						onClick={() => run(() => api.sharedEvent(view.id, name))}
					>
						{name}
					</button>
				))}
				{!events.length && <p className="text-sm text-fg-muted">Esta plantilla no reacciona a eventos.</p>}
			</div>
		</section>
	)
}

// Un campo por cada dato que la plantilla declara; se envían solo los que cambiaron
function Data({ view, run }: Actions) {
	const fields = Object.entries(view.template.vars ?? {}).map(
		([name, initial]) => [name, (view.vars[name] ?? initial) as Scalar] as const,
	)
	const onSubmit = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault()
		const f = new FormData(e.currentTarget)
		const changed: Record<string, Scalar> = {}
		for (const [name, value] of fields) {
			const text = String(f.get(name) ?? '')
			const next = typeof value === 'number' ? Number(text) : typeof value === 'boolean' ? text === 'true' : text
			if (next !== value) changed[name] = next
		}
		if (Object.keys(changed).length) run(() => api.sharedVars(view.id, changed))
	}
	if (!fields.length) return null
	return (
		<form className="card space-y-3 p-4" onSubmit={onSubmit}>
			<h2>Cambiar datos</h2>
			<div className="grid gap-3 sm:grid-cols-2">
				{/* si otra persona cambia un dato, su campo se rehace: guardar no le devuelve el valor viejo */}
				{fields.map(([name, value]) => (
					<label key={`${name}:${String(value)}`} className="field">
						{name}
						{typeof value === 'boolean' ? (
							<select name={name} defaultValue={String(value)}>
								<option value="true">Sí</option>
								<option value="false">No</option>
							</select>
						) : (
							<input
								name={name}
								type={typeof value === 'number' ? 'number' : 'text'}
								step="any"
								defaultValue={String(value ?? '')}
							/>
						)}
					</label>
				))}
			</div>
			<button className="btn btn-primary">Guardar</button>
		</form>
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
