// «Compartir»: quién usa la pantalla y qué puede, e invitar por su nombre de usuario. Solo el dueño llega aquí.
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Permission } from '@atekos/shared'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { Loading } from '../../components/ui'
import { Hoja } from '../../ui/Hoja'
import { permissionWords, Permisos } from '../../ui/Permisos'

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function People({ d }: { d: api.DisplayDetailV2 }) {
	const qc = useQueryClient()
	const id = d.deviceId
	const list = useQuery({ queryKey: ['members', id], queryFn: () => api.getMembers(id), refetchInterval: 5000 })
	const refresh = () => qc.invalidateQueries({ queryKey: ['members', id] })
	const act = useMutation({ mutationFn: (fn: () => Promise<void>) => fn(), onSuccess: refresh })
	const [editing, setEditing] = useState<string>()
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
	const person = members.find((p) => p.userId === editing)

	return (
		<div className="grid gap-12">
			<section aria-label="Quién la usa" className="filas">
				<ul className="filas">
					<li className="fila">
						<div>
							<span className="font-semibold">Tú</span>
							<small className="block">Es tuya</small>
						</div>
					</li>
					{members.map((p) => (
						<li key={p.userId} className="fila">
							<div>
								<span className="font-semibold wrap-anywhere">{p.username}</span>
								<small className="block">
									{p.status === 'invited' ? 'Sin aceptar. Podrá ' : ''}
									{p.status === 'invited' ? permissionWords(p.permissions) : capital(permissionWords(p.permissions))}
								</small>
							</div>
							<button
								type="button"
								className="btn btn-secondary"
								aria-label={`Cambiar permisos de ${p.username}`}
								onClick={() => setEditing(p.userId)}
							>
								Cambiar permisos
							</button>
						</li>
					))}
				</ul>
				{members.length > 0 && (
					<div className="fila">
						<small>{paused ? 'Nadie más puede entrar mientras esté en pausa.' : ''}</small>
						<button
							type="button"
							className="btn btn-secondary"
							onClick={() => act.mutate(() => api.pauseSharing(id, !paused))}
						>
							{paused ? 'Reanudar acceso' : 'Pausar todo'}
						</button>
					</div>
				)}
				{!person && <Problems lines={api.errorLines(act.error)} />}
			</section>

			<form aria-label="Invitar" className="grid gap-4" onSubmit={onSubmit}>
				<h2>Invita a una persona</h2>
				<label className="field">
					Su nombre de usuario
					<input
						required
						maxLength={40}
						autoComplete="off"
						autoCapitalize="none"
						value={username}
						onChange={(e) => setUsername(e.target.value)}
					/>
				</label>
				<div className="grid gap-2">
					<p>Además de mirarla, puede:</p>
					<Permisos value={permissions} onChange={setPermissions} />
					<label className="check">
						<input type="checkbox" checked={link} onChange={(e) => setLink(e.target.checked)} />
						Pedirle ver una de sus pantallas
					</label>
				</div>
				<small>Quien acepte verá lo que muestra esta pantalla. Ajustes y claves siguen siendo solo tuyos.</small>
				<Problems lines={api.errorLines(invite.error)} />
				<button className="btn btn-secondary justify-self-start" disabled={invite.isPending}>
					Invitar
				</button>
				<p role="status" className="estado text-success empty:hidden">
					{invite.isSuccess && `Invitación enviada a ${invite.variables.username}.`}
				</p>
			</form>

			{person && (
				<Hoja titulo={`Qué puede hacer ${person.username}`} onClose={() => setEditing(undefined)}>
					<Permisos
						value={person.permissions}
						who={person.username}
						busy={act.isPending}
						onChange={(next) => act.mutate(() => api.setMemberPermissions(id, person.userId, next))}
					/>
					<Problems lines={api.errorLines(act.error)} />
					<div className="flex flex-wrap justify-between gap-2">
						<button type="button" className="btn btn-secondary" onClick={() => setEditing(undefined)}>
							Listo
						</button>
						<button
							type="button"
							className="btn btn-danger"
							onClick={() => {
								setEditing(undefined)
								act.mutate(() => api.removeMember(id, person.userId))
							}}
						>
							Quitar a {person.username}
						</button>
					</div>
				</Hoja>
			)}
		</div>
	)
}
