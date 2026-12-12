import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as api from '../../api'
import { Icon } from '../../components/Icon'
import { Problems } from '../../components/Problems'
import { Status } from '../../components/Status'

// Webhooks de una pantalla MetaDisplay 2: el servidor avisa a la URL cuando la pantalla envía ese evento
export function Hooks({ deviceId }: { deviceId: string }) {
	const qc = useQueryClient()
	const key = ['display-hooks', deviceId]
	const hooks = useQuery({ queryKey: key, queryFn: () => api.listHooks(deviceId) })
	// Sin tocar nada, lo guardado
	const [edited, setRows] = useState<api.Hook[]>()
	const rows = edited ?? hooks.data ?? []
	const save = useMutation({
		mutationFn: () => api.putHooks(deviceId, rows),
		onSuccess: (saved) => {
			qc.setQueryData(
				key,
				saved.map(({ event, url }) => ({ event, url })),
			)
			setRows(undefined)
		},
	})
	const set = (i: number, change: Partial<api.Hook>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...change } : r)))

	return (
		<form
			className="card"
			aria-labelledby="hooks-title"
			onSubmit={(e) => {
				e.preventDefault()
				save.mutate()
			}}
		>
			<div className="space-y-4 p-4 sm:p-5">
				<div>
					<h2 id="hooks-title">Webhooks</h2>
					<p className="mt-1 text-sm text-fg-muted">
						Cuando la pantalla envía el evento, se avisa a la URL (https). Como mucho, 5.
					</p>
				</div>
				{rows.map((r, i) => (
					<div key={i} className="flex flex-wrap items-end gap-3">
						<label className="field basis-40">
							Evento {i + 1}
							<input
								required
								pattern="[a-z0-9][a-z0-9_\-]{0,31}"
								value={r.event}
								onChange={(e) => set(i, { event: e.target.value })}
							/>
						</label>
						<label className="field min-w-0 flex-1 basis-60">
							URL {i + 1}
							<input type="url" required value={r.url} onChange={(e) => set(i, { url: e.target.value })} />
						</label>
						<button
							type="button"
							className="btn btn-icon btn-ghost"
							aria-label={`Quitar webhook ${i + 1}`}
							onClick={() => setRows(rows.filter((_, j) => j !== i))}
						>
							<Icon name="x" size={18} />
						</button>
					</div>
				))}
				{save.data?.some((h) => h.secret) && (
					<div role="status" className="alert alert-info space-y-1">
						<p>Copia ahora los secretos para comprobar la firma: no se vuelven a mostrar.</p>
						{save.data.map(
							(h) =>
								h.secret && (
									<p key={`${h.event} ${h.url}`} className="break-all">
										{h.event}: <code>{h.secret}</code>
									</p>
								),
						)}
					</div>
				)}
				<Problems lines={[...api.errorLines(hooks.error), ...api.errorLines(save.error)]} />
			</div>
			<div className="flex flex-wrap items-center justify-end gap-3 border-t border-line px-4 py-3 sm:px-5">
				<Status m={save} text="Guardados." />
				{/* Sin la lista cargada no se guarda: el PUT la reemplaza entera */}
				<button
					type="button"
					className="btn btn-ghost"
					disabled={!hooks.data || rows.length >= 5}
					onClick={() => setRows([...rows, { event: '', url: '' }])}
				>
					<Icon name="plus" size={16} />
					Añadir webhook
				</button>
				<button className="btn btn-primary" disabled={!edited || save.isPending}>
					Guardar webhooks
				</button>
			</div>
		</form>
	)
}
