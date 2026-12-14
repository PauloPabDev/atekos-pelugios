import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Permission } from '@atekos/shared'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { Loading, Switch } from '../../components/ui'
import { ActivityList, PERMISSIONS, PermissionChecks } from './common'

const useMembers = (deviceId: string) =>
	useQuery({ queryKey: ['members', deviceId], queryFn: () => api.getMembers(deviceId), refetchInterval: 5000 })

export function SharedBadge({ deviceId }: { deviceId: string }) {
	const { data } = useMembers(deviceId)
	const n = data?.members?.length
	if (!n) return null
	return <span className="badge">{data.paused ? 'Acceso en pausa' : `Compartida con ${n}`}</span>
}

// Pestaña «Personas» de la pantalla: quién entra y qué puede hacer
export function People({ d }: { d: api.DisplayDetailV2 }) {
	const qc = useQueryClient()
	const id = d.deviceId
	const list = useMembers(id)
	const refresh = () => qc.invalidateQueries({ queryKey: ['members', id] })
	const act = useMutation({ mutationFn: (fn: () => Promise<void>) => fn(), onSuccess: refresh })
	const [permissions, setPermissions] = useState<Permission[]>([])
	const invite = useMutation({ mutationFn: (v: Parameters<typeof api.inviteMember>[1]) => api.inviteMember(id, v) })

	const onSubmit = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault()
		const form = e.currentTarget
		const f = new FormData(form)
		invite.mutate(
			{ username: String(f.get('username')).trim(), permissions, link: f.get('link') === 'on' },
			{
				onSuccess: () => {
					form.reset()
					setPermissions([])
					void refresh()
				},
			},
		)
	}

	if (!list.data) return list.error ? <Problems lines={api.errorLines(list.error)} /> : <Loading />
	const { members, paused, activity } = list.data

	return (
		<div className="space-y-4">
			<form className="card space-y-3 p-4" onSubmit={onSubmit}>
				<h2>Invitar</h2>
				<p className="text-sm text-fg-muted">
					Quien acepte verá los datos que muestra esta pantalla. Borrar, tokens, webhooks y ajustes siguen siendo solo
					tuyos.
				</p>
				<label className="field max-w-xs">
					Nombre de usuario
					<input name="username" required maxLength={40} autoComplete="off" />
				</label>
				<PermissionChecks value={permissions} onChange={setPermissions} />
				<label className="flex items-center gap-1.5 text-sm">
					<input type="checkbox" name="link" />
					Vincular: pedirle que me deje ver también una pantalla suya
				</label>
				<Problems lines={api.errorLines(invite.error)} />
				<button className="btn btn-primary" disabled={invite.isPending}>
					Invitar
				</button>
			</form>

			{members.length > 0 && (
				<section className="card p-4">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<h2>Personas</h2>
						<button
							type="button"
							className={paused ? 'btn btn-primary' : 'btn btn-secondary'}
							onClick={() => act.mutate(() => api.pauseSharing(id, !paused))}
						>
							{paused ? 'Reanudar acceso' : 'Pausar todo'}
						</button>
					</div>
					<ul className="mt-2 divide-y divide-line">
						{members.map((p) => (
							<li key={p.userId} className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3 text-sm">
								<span className="min-w-32 font-medium">
									{p.username} {p.status === 'invited' && <span className="badge">Sin aceptar</span>}
								</span>
								{PERMISSIONS.map(([permission, label]) => {
									const on = p.permissions.includes(permission)
									const next = on ? p.permissions.filter((x) => x !== permission) : [...p.permissions, permission]
									return (
										<span key={permission} className="flex items-center gap-1.5">
											<Switch
												checked={on}
												label={`${label}: ${p.username}`}
												busy={act.isPending}
												onChange={() => act.mutate(() => api.setMemberPermissions(id, p.userId, next))}
											/>
											{label}
										</span>
									)
								})}
								<button
									type="button"
									className="btn btn-ghost ml-auto"
									onClick={() => act.mutate(() => api.removeMember(id, p.userId))}
								>
									Quitar
								</button>
							</li>
						))}
					</ul>
					<Problems lines={api.errorLines(act.error)} />
				</section>
			)}
			<ActivityList items={activity} />
		</div>
	)
}
