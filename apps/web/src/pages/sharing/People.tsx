import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Permission } from '@atekos/shared'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { Loading } from '../../components/ui'
import { Chip, Permisos } from '../../dicho/Permisos'

const useMembers = (deviceId: string) =>
	useQuery({ queryKey: ['members', deviceId], queryFn: () => api.getMembers(deviceId), refetchInterval: 5000 })

export function SharedBadge({ deviceId }: { deviceId: string }) {
	const { data } = useMembers(deviceId)
	const n = data?.members?.length
	if (!n) return null
	return <span className="badge">{data.paused ? 'Acceso en pausa' : `Compartida con ${n}`}</span>
}

// «Compartir»: la invitación es una frase con los permisos dentro; debajo, quién la usa. Solo el dueño llega aquí.
export function People({ d }: { d: api.DisplayDetailV2 }) {
	const qc = useQueryClient()
	const id = d.deviceId
	const list = useMembers(id)
	const refresh = () => qc.invalidateQueries({ queryKey: ['members', id] })
	const act = useMutation({ mutationFn: (fn: () => Promise<void>) => fn(), onSuccess: refresh })
	const [permissions, setPermissions] = useState<Permission[]>(['datos'])
	const [link, setLink] = useState(false)
	const [username, setUsername] = useState('')
	const invite = useMutation({
		mutationFn: (v: Parameters<typeof api.inviteMember>[1]) => api.inviteMember(id, v),
		onSuccess: () => {
			setUsername('')
			return refresh()
		},
	})

	const onSubmit = (e: FormEvent) => {
		e.preventDefault()
		invite.mutate({ username: username.trim(), permissions, link })
	}

	if (!list.data) return list.error ? <Problems lines={api.errorLines(list.error)} /> : <Loading />
	const { members, paused } = list.data

	return (
		<div className="space-y-8">
			<form aria-label="Invitar" className="space-y-4" onSubmit={onSubmit}>
				<p className="frase">
					Quiero compartir {d.name} con{' '}
					<input
						className="w-input"
						aria-label="Nombre de usuario"
						placeholder="usuario"
						required
						maxLength={40}
						autoComplete="off"
						autoCapitalize="none"
						size={Math.max(7, username.length)}
						value={username}
						onChange={(e) => setUsername(e.target.value)}
					/>
					. Puede <Permisos value={permissions} onChange={setPermissions} />. Y{' '}
					<Chip on={link} onClick={() => setLink(!link)}>
						le pido ver una suya
					</Chip>
					.
				</p>
				<p className="text-fg-muted">
					Quien acepte verá los datos que muestra esta pantalla. Borrar, tokens, webhooks y ajustes siguen siendo solo
					tuyos.
				</p>
				<Problems lines={api.errorLines(invite.error)} />
				<button className="btn btn-primary" disabled={invite.isPending}>
					Invitar
				</button>
				<p role="status" className="font-semibold empty:hidden">
					{invite.isSuccess && `Invitación enviada a ${invite.variables.username}.`}
				</p>
			</form>

			{members.length > 0 && (
				<section aria-labelledby="quien" className="space-y-3 border-t-[3px] border-fg pt-3">
					<h2 id="quien">Quién la usa</h2>
					<ul className="divide-y-2 divide-line">
						{members.map((p) => (
							<li key={p.userId} className="space-y-1 py-4">
								<p className="media">
									{p.username}
									{p.status === 'invited' && ' (sin aceptar)'} puede{' '}
									<Permisos
										value={p.permissions}
										who={p.username}
										busy={act.isPending}
										onChange={(next) => act.mutate(() => api.setMemberPermissions(id, p.userId, next))}
									/>
									.
								</p>
								<button
									type="button"
									className="btn btn-ghost -ml-3"
									aria-label={`Quitar a ${p.username}`}
									onClick={() => act.mutate(() => api.removeMember(id, p.userId))}
								>
									Quitar a {p.username}
								</button>
							</li>
						))}
					</ul>
					<button
						type="button"
						className={paused ? 'btn btn-primary' : 'btn btn-secondary'}
						onClick={() => act.mutate(() => api.pauseSharing(id, !paused))}
					>
						{paused ? 'Reanudar acceso' : 'Pausar todo'}
					</button>
					<Problems lines={api.errorLines(act.error)} />
				</section>
			)}
		</div>
	)
}
