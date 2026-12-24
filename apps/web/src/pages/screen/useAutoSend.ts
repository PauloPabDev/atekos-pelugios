// Cada cambio sale solo: se junta lo pendiente, va una petición a la vez y se avisa cuando llegó.
import { useEffect, useRef, useState } from 'react'
import * as api from '../../api'

export type Value = string | number | boolean | number[] | null
export type Draft = string | boolean
export type SendStatus = { kind: 'idle' | 'sending' | 'arrived' | 'sent' | 'saved' } | { kind: 'error'; error: Error }

export type Target = {
	online: boolean
	send: (values: Record<string, Value>) => Promise<unknown>
	/** Lo que la pantalla dice tener ahora */
	state: () => Promise<api.DeviceState>
	/** Vuelve a leer lo guardado */
	refresh: () => Promise<unknown>
}

// El invitado tiene 60 cambios por minuto: arrastrando un color no se pasa de ahí
const MIN_GAP_MS = 1100
const RETRY_429_MS = 5000

const same = (a: unknown, b: unknown) =>
	typeof a === 'number' && typeof b === 'number'
		? Math.abs(a - b) <= 1e-3 * Math.max(1, Math.abs(a))
		: JSON.stringify(a) === JSON.stringify(b)

export function useAutoSend(target: Target) {
	const [drafts, setDrafts] = useState<Record<string, Draft>>({})
	const [status, setStatus] = useState<SendStatus>({ kind: 'idle' })
	const latest = useRef(target)
	latest.current = target
	const c = useRef({
		queue: {} as Record<string, { value: Value; draft: Draft | undefined }>,
		timer: undefined as ReturnType<typeof setTimeout> | undefined,
		busy: false,
		sentAt: 0,
		batch: 0,
	}).current

	// `keep`: mientras se arrastra no se vuelve a empezar la espera; si no, no saldría nada hasta soltar
	const schedule = (delay: number, keep = false) => {
		if (keep && c.timer !== undefined) return
		clearTimeout(c.timer)
		c.timer = setTimeout(() => void flush(), Math.max(delay, c.sentAt + MIN_GAP_MS - Date.now()))
	}

	async function flush() {
		clearTimeout(c.timer)
		c.timer = undefined
		if (c.busy || !Object.keys(c.queue).length) return
		const batch = c.queue
		c.queue = {}
		c.busy = true
		c.sentAt = Date.now()
		const n = ++c.batch
		const values = Object.fromEntries(Object.entries(batch).map(([k, v]) => [k, v.value]))
		setStatus({ kind: 'sending' })
		try {
			await latest.current.send(values)
		} catch (error) {
			// lo que no salió vuelve a la cola, sin pisar lo escrito mientras tanto
			c.queue = { ...batch, ...c.queue }
			c.busy = false
			setStatus({ kind: 'error', error: error as Error })
			if (error instanceof api.HttpError && error.status === 429) schedule(RETRY_429_MS)
			return
		}
		await latest.current.refresh().catch(() => {})
		// el campo vuelve a seguir a lo guardado, salvo que ya se haya escrito otra cosa
		setDrafts((old) =>
			Object.fromEntries(
				Object.entries(old).filter(([k, v]) => !(k in batch) || k in c.queue || batch[k]!.draft !== v),
			),
		)
		c.busy = false
		if (Object.keys(c.queue).length) return schedule(0)
		if (!latest.current.online) return setStatus({ kind: 'saved' })
		setStatus({ kind: 'sent' })
		// La placa no confirma los datos: se le pregunta qué tiene. Firmware viejo o sin respuesta: queda en «enviado»
		const got = await latest.current.state().catch(() => undefined)
		const vars = got?.fresh ? { ...got.state?.vars, ...got.state?.lists } : undefined
		const arrived = !!vars && Object.entries(values).every(([k, v]) => v === null || same(v, vars[k]))
		if (arrived && n === c.batch) setStatus({ kind: 'arrived' })
	}

	// Al salir de la página, lo que esperaba su turno sale igual
	useEffect(
		() => () => {
			clearTimeout(c.timer)
			const values = Object.fromEntries(Object.entries(c.queue).map(([k, v]) => [k, v.value]))
			c.queue = {}
			if (Object.keys(values).length) void latest.current.send(values).catch(() => {})
		},
		[c],
	)

	return {
		drafts,
		status,
		/** `value` ausente: lo escrito todavía no vale y no se envía */
		edit(name: string, draft: Draft, value: Value | undefined, delay: number, live = false) {
			setDrafts((old) => ({ ...old, [name]: draft }))
			if (value === undefined) delete c.queue[name]
			else {
				c.queue[name] = { value, draft }
				schedule(delay, live)
			}
		},
		/** Sin borrador: un atajo o «Volver al valor inicial» */
		put(values: Record<string, Value>) {
			setDrafts((old) => Object.fromEntries(Object.entries(old).filter(([k]) => !(k in values))))
			for (const [k, value] of Object.entries(values)) c.queue[k] = { value, draft: undefined }
			schedule(0)
		},
		flush: () => schedule(0),
	}
}
export type AutoSend = ReturnType<typeof useAutoSend>
