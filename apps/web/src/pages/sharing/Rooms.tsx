import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import type { RoomDetail } from '@atekos/shared'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { EmptyState, Loading, PageHeader } from '../../components/ui'
import { useTitle } from '../../hooks/useTitle'
import { ago } from '../../labels'
import chat from '../../examples-v2/chat.json'
import { ScreenTabs } from './common'

export function Rooms() {
	useTitle('Salas')
	const navigate = useNavigate()
	const list = useQuery({ queryKey: ['rooms'], queryFn: api.listRooms, refetchInterval: 5000 })
	const create = useMutation({ mutationFn: api.createRoom, onSuccess: (r) => navigate(`/salas/${r.id}`) })

	return (
		<div className="space-y-4">
			<ScreenTabs />
			<PageHeader title="Salas" description="Un chat entre pantallas: lo que se escribe sale en la de cada persona." />
			<form
				className="flex flex-wrap items-end gap-2"
				onSubmit={(e) => {
					e.preventDefault()
					create.mutate(String(new FormData(e.currentTarget).get('name')))
				}}
			>
				<label className="field">
					Nueva sala
					<input name="name" required maxLength={60} placeholder="Nombre" />
				</label>
				<button className="btn btn-primary" disabled={create.isPending}>
					Crear
				</button>
			</form>
			<Problems lines={[...api.errorLines(list.error), ...api.errorLines(create.error)]} />
			{list.isPending && <Loading />}
			{list.data?.length === 0 && (
				<EmptyState icon="screen" title="Todavía no tienes salas">
					Crea una e invita a alguien por su nombre de usuario.
				</EmptyState>
			)}
			<ul className="card divide-y divide-line overflow-hidden empty:hidden" aria-label="Salas">
				{list.data?.map((r) => (
					<li key={r.id} className="relative flex items-center gap-2 px-4 py-3 hover:bg-subtle">
						<Link to={`/salas/${r.id}`} className="font-medium text-fg after:absolute after:inset-0">
							{r.name}
						</Link>
						<span className="text-sm text-fg-muted">de {r.owner}</span>
						{r.status === 'invited' && <span className="badge ml-auto">Invitación</span>}
					</li>
				))}
			</ul>
		</div>
	)
}

export function RoomPage() {
	const { id = '' } = useParams()
	const navigate = useNavigate()
	const qc = useQueryClient()
	const room = useQuery({ queryKey: ['room', id], queryFn: () => api.getRoom(id), refetchInterval: 3000, retry: false })
	useTitle(room.data?.name ?? 'Salas')
	const act = useMutation({
		mutationFn: (fn: () => Promise<void>) => fn(),
		onSuccess: () => qc.invalidateQueries({ queryKey: ['room', id] }),
	})
	const leave = useMutation({
		mutationFn: () => api.leaveRoom(id),
		onSuccess: async () => {
			await qc.invalidateQueries({ queryKey: ['rooms'] })
			navigate('/salas')
		},
	})
	const r = room.data

	if (room.error || !r)
		return (
			<div className="space-y-4">
				<ScreenTabs />
				{room.error ? <Problems lines={api.errorLines(room.error)} /> : <Loading />}
			</div>
		)
	const invited = r.status === 'invited'

	return (
		<div className="space-y-4">
			<ScreenTabs />
			<PageHeader
				title={r.name}
				description={`Sala de ${r.owner}`}
				actions={
					<>
						{invited && (
							<button
								type="button"
								className="btn btn-ghost"
								onClick={() => act.mutate(() => api.blockUser(r.owner), { onSuccess: () => navigate('/salas') })}
							>
								Bloquear a {r.owner}
							</button>
						)}
						<button type="button" className="btn btn-ghost" onClick={() => leave.mutate()}>
							{r.isOwner ? 'Borrar la sala' : invited ? 'Rechazar' : 'Salir'}
						</button>
					</>
				}
			/>
			<Problems lines={api.errorLines(act.error)} />
			<ScreenChoice room={r} run={(fn) => act.mutate(fn)} first={invited} />
			{!invited && <Chat room={r} />}
			<section className="card space-y-2 p-4 text-sm">
				<h2>Personas</h2>
				<ul className="space-y-1">
					{r.members.map((m) => (
						<li key={m.userId} className="flex flex-wrap items-center gap-2">
							<span className="font-medium">{m.username}</span>
							{m.status === 'invited' ? (
								<span className="badge">Sin aceptar</span>
							) : (
								<span className="text-fg-muted">{m.hasScreen ? 'con pantalla' : 'desde la web'}</span>
							)}
							{r.isOwner && m.username !== r.owner && (
								<button
									type="button"
									className="btn btn-ghost ml-auto"
									onClick={() => act.mutate(() => api.removeFromRoom(id, m.userId))}
								>
									Sacar
								</button>
							)}
						</li>
					))}
				</ul>
				{r.isOwner && (
					<form
						className="flex flex-wrap items-end gap-2"
						onSubmit={(e) => {
							e.preventDefault()
							const form = e.currentTarget
							const username = String(new FormData(form).get('username')).trim()
							act.mutate(() => api.inviteToRoom(id, username), { onSuccess: () => form.reset() })
						}}
					>
						<label className="field">
							Invitar por nombre de usuario
							<input name="username" required maxLength={40} autoComplete="off" />
						</label>
						<button className="btn btn-secondary">Invitar</button>
					</form>
				)}
			</section>
		</div>
	)
}

// Entrar (o cambiar de pantalla): en cuál salen los mensajes
function ScreenChoice({
	room,
	run,
	first,
}: {
	room: RoomDetail
	run: (fn: () => Promise<void>) => void
	first: boolean
}) {
	const displays = useQuery({ queryKey: ['displays'], queryFn: api.listDisplays })
	const screens = displays.data?.filter((d) => d.protocol === 2) ?? []
	// '' = sin elegir (ya hay pantalla); 'web' = ninguna
	const [choice, setChoice] = useState('')
	const value = choice || (room.screen ? '' : 'web')
	const deviceId = value === 'web' ? '' : value
	const [withTemplate, setWithTemplate] = useState(true)

	async function join() {
		await api.joinRoom(room.id, deviceId || undefined)
		if (!deviceId || !withTemplate) return
		// si ya hay una «chat» en la pantalla se activa la suya, sin pisarla
		const d = await api.getDisplay(deviceId)
		if (d.templates.some((t) => t.id === 'chat')) await api.patchDisplay(deviceId, { activeTemplateId: 'chat' })
		else await api.putTemplateV2(deviceId, chat)
	}

	return (
		<section className="card flex flex-wrap items-end gap-3 p-4">
			<label className="field">
				{room.screen ? `Los mensajes salen en «${room.screen}». Cambiar a` : 'Mostrar los mensajes en'}
				<select value={value} onChange={(e) => setChoice(e.target.value)}>
					{room.screen && (
						<option value="" disabled>
							Elegir…
						</option>
					)}
					<option value="web">Solo en la web</option>
					{screens.map((d) => (
						<option key={d.deviceId} value={d.deviceId}>
							{d.name}
						</option>
					))}
				</select>
			</label>
			{deviceId && (
				<label className="flex items-center gap-1.5 text-sm">
					<input type="checkbox" checked={withTemplate} onChange={(e) => setWithTemplate(e.target.checked)} />
					Poner la plantilla Chat
				</label>
			)}
			<button type="button" className="btn btn-primary" onClick={() => run(join)} disabled={!value}>
				{first ? 'Entrar' : 'Aplicar'}
			</button>
		</section>
	)
}

function Chat({ room }: { room: RoomDetail }) {
	const qc = useQueryClient()
	const send = useMutation({
		mutationFn: (text: string) => api.postRoom(room.id, text),
		onSuccess: () => qc.invalidateQueries({ queryKey: ['room', room.id] }),
	})
	const onSubmit = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault()
		const form = e.currentTarget
		send.mutate(String(new FormData(form).get('text')), { onSuccess: () => form.reset() })
	}
	return (
		<section className="card space-y-3 p-4">
			<h2>Mensajes</h2>
			<ul className="max-h-80 space-y-1 overflow-y-auto text-sm" aria-live="polite">
				{room.messages.map((m) => (
					<li key={m.id} className="break-words">
						<strong>{m.mine ? 'Tú' : m.author}:</strong> {m.text} <span className="text-fg-muted">· {ago(m.at)}</span>
					</li>
				))}
				{!room.messages.length && <li className="text-fg-muted">Sin mensajes todavía. Se guardan 30 días.</li>}
			</ul>
			<form className="flex gap-2" onSubmit={onSubmit}>
				<input
					name="text"
					required
					maxLength={120}
					autoComplete="off"
					aria-label="Mensaje"
					className="min-w-0 flex-1"
				/>
				<button className="btn btn-primary" disabled={send.isPending}>
					Enviar
				</button>
			</form>
			<Problems lines={api.errorLines(send.error)} />
		</section>
	)
}
