// Estado en vivo de las pantallas (SPEC-2.4 §7): un EventSource sobre /api/v1/stream y un almacén pequeño sin librerías.
// Los tipos vienen de @atekos/shared/v2 (m24.ts, esquemas zod de la SPEC); aquí no se revalida: el servidor es de confianza
// y un mensaje roto se descarta. `onMessage` solo comprueba la forma mínima.
import type { LiveDisplay, StreamEventName, StreamEventOf } from '@atekos/shared/v2'

export type { LiveDisplay }
export type Level = StreamEventOf<'alert'>['level']
export type Scalar = string | number | boolean | null

export type LiveInfo = Omit<StreamEventOf<'info'>, 'displayId'>
export type LiveAlert = StreamEventOf<'alert'>
// Lo que guarda el almacén por pantalla: la ficha del snapshot + lo que fueron contando los eventos
export type LiveDisplayState = LiveDisplay & {
	info?: LiveInfo
	lastAlert?: LiveAlert
	/** por qué se fue la última vez (`closed`, `timeout`, `replaced`, `revoked`) */
	reason?: string
}

// Cada tipo de evento con lo que lleva su `data:` (SPEC §7)
export type LiveEvents = { [K in StreamEventName]: StreamEventOf<K> }
export type LiveEventType = StreamEventName

/** `live`: hay enlace y snapshot fresco. `reconnecting`: cualquier otra cosa (aún sin enlace, o caído). */
export type Connection = 'live' | 'reconnecting'
/** `idle`: sin EventSource o sin arrancar · `connecting`: primer intento · `live` · `reconnecting`: se cayó */
export type LiveStatus = 'idle' | 'connecting' | 'live' | 'reconnecting'

export type LiveState = {
	status: LiveStatus
	connection: Connection
	/** ya llegó un snapshot en este enlace: los datos de `displays` son frescos */
	ready: boolean
	displays: Record<string, LiveDisplayState>
}

// Lo mínimo de EventSource que usamos (un doble en los tests lo cumple sin heredar nada)
export interface SourceLike {
	readyState: number
	addEventListener(type: string, cb: (e: MessageEvent<string>) => void): void
	close(): void
	onopen: ((e: Event) => void) | null
	onerror: ((e: Event) => void) | null
}
export type SourceFactory = (url: string) => SourceLike

const TYPES: LiveEventType[] = [
	'snapshot',
	'presence',
	'info',
	'template',
	'vars',
	'event',
	'alert',
	'delivery',
	'claimed',
	'deleted',
]
const CLOSED = 2
export const STREAM_URL = '/api/v1/stream'
// Espera creciente al reintentar a mano (cuando el navegador desiste, p. ej. tras un 401)
const backoff = (n: number) => Math.min(30_000, 1000 * 2 ** n)

type Listener<T extends LiveEventType> = (data: LiveEvents[T]) => void
type Entry = { key: string; type: LiveEventType | '*'; cb: (...a: never[]) => void }

const EMPTY: LiveState = { status: 'idle', connection: 'reconnecting', ready: false, displays: {} }

export class LiveStore {
	private state: LiveState = EMPTY
	private listeners = new Set<() => void>()
	private subs = new Set<Entry>()
	private source: SourceLike | null = null
	private tries = 0
	private retry: ReturnType<typeof setTimeout> | undefined
	private watchdog: ReturnType<typeof setInterval> | undefined
	private lastMessage = 0
	private seenPing = false
	private now: () => number

	constructor(
		private create: SourceFactory | null = typeof EventSource === 'undefined'
			? null
			: (url) => new EventSource(url, { withCredentials: true }) as unknown as SourceLike,
		now: () => number = Date.now,
	) {
		this.now = now
	}

	// ---- lectura (useSyncExternalStore) ----
	getSnapshot = () => this.state
	/** Cambios del estado completo (lo que usa useSyncExternalStore) */
	listen = (cb: () => void) => {
		this.listeners.add(cb)
		return () => void this.listeners.delete(cb)
	}

	/** La pantalla por su id o por su identificador de placa (md-…) */
	find(key: string | undefined): LiveDisplayState | undefined {
		if (!key) return undefined
		const { displays } = this.state
		return displays[key] ?? Object.values(displays).find((d) => d.hardwareId.toLowerCase() === key.toLowerCase())
	}

	/** Eventos de una pantalla (`displayId` o su md-…), o de todas con '*'. Devuelve la baja. */
	subscribe<T extends LiveEventType>(displayId: string, type: T, cb: Listener<T>): () => void
	subscribe(
		displayId: string,
		type: '*',
		cb: <T extends LiveEventType>(data: LiveEvents[T], type: T) => void,
	): () => void
	subscribe(displayId: string, type: LiveEventType | '*', cb: (...a: never[]) => void) {
		const entry: Entry = { key: displayId, type, cb }
		this.subs.add(entry)
		return () => void this.subs.delete(entry)
	}

	// ---- ciclo de vida ----
	start() {
		if (this.source || !this.create) return
		this.set({ status: this.state.status === 'reconnecting' ? 'reconnecting' : 'connecting' })
		this.open()
		globalThis.addEventListener?.('offline', this.onOffline)
		globalThis.addEventListener?.('online', this.onOnline)
	}

	stop() {
		clearTimeout(this.retry)
		clearInterval(this.watchdog)
		this.source?.close()
		this.source = null
		globalThis.removeEventListener?.('offline', this.onOffline)
		globalThis.removeEventListener?.('online', this.onOnline)
		this.state = EMPTY
		this.emit()
	}

	private onOffline = () => this.drop()
	private onOnline = () => {
		if (this.state.status !== 'live') this.reopen(0)
	}

	private open() {
		const src = this.create!(STREAM_URL)
		this.source = src
		this.lastMessage = this.now()
		this.seenPing = false
		src.onopen = () => {
			// Conectado no es fresco: «live» espera al snapshot
			this.tries = 0
		}
		src.onerror = () => {
			this.drop()
			// El navegador reintenta solo mientras no esté CLOSED; si desistió (401, 5xx…), lo hacemos nosotros
			if (src.readyState === CLOSED) this.reopen(backoff(this.tries++))
		}
		for (const t of TYPES) src.addEventListener(t, (e) => this.onMessage(t, e.data))
		// Un `ping` explícito (si el servidor lo manda) permite detectar un enlace colgado; sin él, el navegador avisa
		src.addEventListener('ping', () => {
			this.seenPing = true
			this.lastMessage = this.now()
		})
		clearInterval(this.watchdog)
		this.watchdog = setInterval(() => {
			if (this.seenPing && this.now() - this.lastMessage > 45_000) {
				this.drop()
				this.reopen(0)
			}
		}, 10_000)
	}

	private reopen(wait: number) {
		clearTimeout(this.retry)
		this.retry = setTimeout(() => {
			this.source?.close()
			this.source = null
			if (this.create) this.open()
		}, wait)
	}

	// El enlace no es fiable: nada de lo guardado se puede dar por actual
	private drop() {
		if (this.state.status === 'idle') return
		this.set({ status: 'reconnecting', ready: false })
	}

	// ---- eventos ----
	private onMessage(type: LiveEventType, raw: string) {
		this.lastMessage = this.now()
		let data: LiveEvents[LiveEventType]
		try {
			data = JSON.parse(raw)
		} catch {
			return // un mensaje roto no tumba el flujo
		}
		if (!data || typeof data !== 'object') return
		if (type === 'snapshot') {
			const list = (data as LiveEvents['snapshot']).displays
			if (!Array.isArray(list)) return
			this.tries = 0
			// Lo que cuentan los eventos (info, alertas) se conserva si la pantalla sigue
			const displays = Object.fromEntries(
				list.map((d) => [d.id, { ...this.state.displays[d.id], ...d } as LiveDisplayState]),
			)
			this.set({ status: 'live', ready: true, displays })
		} else if (typeof (data as { displayId?: unknown }).displayId === 'string') {
			this.apply(type, data as never)
		}
		this.dispatch(type, data)
	}

	private apply(type: Exclude<LiveEventType, 'snapshot'>, d: LiveEvents[typeof type] & { displayId: string }) {
		const { displays } = this.state
		if (type === 'deleted')
			return this.set({ displays: Object.fromEntries(Object.entries(displays).filter(([k]) => k !== d.displayId)) })
		const prev = displays[d.displayId] ?? { id: d.displayId, hardwareId: '', name: '', online: false, lastSeenAt: null }
		let next: LiveDisplayState
		if (type === 'presence') {
			const p = d as LiveEvents['presence']
			const rest = { ...prev }
			delete rest.reason
			next = {
				...rest,
				online: p.online,
				lastSeenAt: p.at,
				...(p.online && p.connectedSince ? { connectedSince: p.connectedSince } : {}),
				...(p.reason ? { reason: p.reason } : {}),
			}
			if (!p.online) delete next.connectedSince
		} else if (type === 'info') {
			const info: Partial<LiveEvents['info']> = { ...(d as LiveEvents['info']) }
			delete info.displayId
			next = {
				...prev,
				info: { ...prev.info, ...info },
				...(info.fw ? { fw: info.fw } : {}),
				...(info.rssi !== undefined ? { rssi: info.rssi } : {}),
			}
		} else if (type === 'template') {
			const t = d as LiveEvents['template']
			next = { ...prev, templateId: t.templateId, rev: t.rev }
		} else if (type === 'alert') next = { ...prev, lastAlert: d as LiveAlert }
		else if (type === 'claimed')
			next = { ...prev, hardwareId: prev.hardwareId || (d as LiveEvents['claimed']).deviceId }
		else return // vars, event, delivery: no cambian la ficha (los oyentes sí los reciben)
		this.set({ displays: { ...displays, [d.displayId]: next } })
	}

	private dispatch(type: LiveEventType, data: LiveEvents[LiveEventType]) {
		const id = (data as { displayId?: string }).displayId
		const hw = id && this.state.displays[id]?.hardwareId.toLowerCase()
		for (const s of [...this.subs])
			if (
				(s.type === '*' || s.type === type) &&
				(s.key === '*' || !id || s.key === id || (!!hw && s.key.toLowerCase() === hw))
			) {
				if (s.type === '*') (s.cb as (d: unknown, t: string) => void)(data, type)
				else (s.cb as (d: unknown) => void)(data)
			}
	}

	private set(patch: Partial<LiveState>) {
		const next = { ...this.state, ...patch }
		next.connection = next.status === 'live' ? 'live' : 'reconnecting'
		this.state = next
		this.emit()
	}

	private emit() {
		for (const l of [...this.listeners]) l()
	}
}
