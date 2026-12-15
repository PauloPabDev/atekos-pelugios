import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { Status } from '../../components/Status'
import { EXPLAIN } from './common'
import type { D } from './DisplayLayout'

const CARD_HEAD = 'border-b border-line px-4 py-3 sm:px-5'
const CARD_FOOT = 'flex flex-wrap items-center justify-end gap-3 border-t border-line px-4 py-3 sm:px-5'

export function ManualEvent({ d }: { d: D }) {
	const [invalid, setInvalid] = useState('')
	const qc = useQueryClient()
	const send = useMutation({
		// sin nombre de evento, son solo variables (se guardan y llegan al conectarse)
		mutationFn: (e: { name: string; v?: unknown }) =>
			e.name ? api.sendEvent(d.deviceId, e) : api.patchVars(d.deviceId, e.v as Record<string, unknown>),
		onSuccess: () => qc.invalidateQueries({ queryKey: ['display', d.deviceId] }),
	})
	const onSubmit = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault()
		const form = new FormData(e.currentTarget)
		const name = String(form.get('name'))
		const text = String(form.get('v')).trim()
		setInvalid('')
		if (!name && !text) return setInvalid('Escribe un evento, unas variables o las dos cosas.')
		if (name && !d.online) return setInvalid('La pantalla no está conectada: el evento no llegaría.')
		try {
			send.mutate(text ? { name, v: JSON.parse(text) } : { name })
		} catch (err) {
			send.reset() // que no quede el «enviado» (o el error) del intento anterior
			setInvalid(`No es JSON válido: ${(err as Error).message}`)
		}
	}

	return (
		<form className="card" aria-labelledby="evento" onSubmit={onSubmit}>
			<h2 id="evento" className={CARD_HEAD}>
				Mensaje a mano
			</h2>
			<div className="space-y-4 p-4 sm:p-5">
				{!d.online && (
					<p className="alert alert-info">Sin conexión: un evento no llegaría; las variables sí, al conectarse.</p>
				)}
				<label className="field">
					Nombre del evento (opcional)
					<input name="name" pattern="[a-z0-9][a-z0-9_\-]{0,31}" autoComplete="off" spellCheck={false} />
				</label>
				<label className="field">
					Variables (JSON, opcional)
					<textarea name="v" rows={2} spellCheck={false} placeholder='{"ventas": 12}' />
				</label>
				<Problems lines={[...(invalid ? [invalid] : []), ...api.errorLines(send.error, EXPLAIN)]} />
			</div>
			<div className={CARD_FOOT}>
				<Status m={send} text="Mensaje enviado." />
				<button className="btn btn-primary" disabled={send.isPending}>
					Enviar mensaje
				</button>
			</div>
		</form>
	)
}
