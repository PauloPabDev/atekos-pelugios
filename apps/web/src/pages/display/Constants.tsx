import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as api from '../../api'
import { EMPTY_DRAFT, KeyValueEditor, kvChanges, type KvDraft } from '../../components/KeyValueEditor'
import { Problems } from '../../components/Problems'
import { Status } from '../../components/Status'
import { Loading } from '../../components/ui'
import type { D } from './DisplayLayout'

const CARD_HEAD = 'border-b border-line px-4 py-3 sm:px-5'
const CARD_FOOT = 'flex flex-wrap items-center justify-end gap-3 border-t border-line px-4 py-3 sm:px-5'

export function Constants({ d }: { d: D }) {
	const qc = useQueryClient()
	const key = ['display-constants', d.deviceId]
	const query = useQuery({ queryKey: key, queryFn: () => api.getConstants(d.deviceId) })
	const [draft, setDraft] = useState<KvDraft>(EMPTY_DRAFT)
	const data = query.data?.constants ?? {}
	const { patch, remove, errors, count } = kvChanges(data, draft)
	const save = useMutation({
		mutationFn: () =>
			api.putConstants(
				d.deviceId,
				Object.fromEntries(Object.entries({ ...data, ...patch }).filter(([k]) => !remove.includes(k))),
			),
		onSuccess: (r) => {
			qc.setQueryData(key, r)
			setDraft(EMPTY_DRAFT)
		},
	})

	return (
		<form
			className="card"
			aria-label="Datos fijos de esta pantalla"
			onSubmit={(e) => {
				e.preventDefault()
				save.mutate()
			}}
		>
			<div className={CARD_HEAD}>
				<h2>Datos fijos de esta pantalla</h2>
				<p className="mt-1 text-sm text-fg-muted">
					Valores que no cambian y que la plantilla puede usar (nombre del sitio, número de mesa…). Son de esta pantalla: no se pierden al cambiar de plantilla.
				</p>
			</div>
			{query.isPending && (
				<div className="px-4">
					<Loading />
				</div>
			)}
			{query.data && <KeyValueEditor value={data} draft={draft} onChange={setDraft} strict />}
			<div className="px-4 sm:px-5">
				<Problems lines={[...api.errorLines(query.error), ...api.errorLines(save.error)]} />
			</div>
			<div className={CARD_FOOT}>
				<Status m={save} text="Datos fijos guardados." />
				<button className="btn btn-primary" disabled={!count || Object.keys(errors).length > 0 || save.isPending}>
					Guardar datos fijos
				</button>
			</div>
		</form>
	)
}
