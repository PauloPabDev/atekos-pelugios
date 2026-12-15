import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { LiveStore, STREAM_URL, type SourceFactory } from './liveStore'

// Doble mínimo de EventSource (sin React: aquí solo se prueba el almacén)
class Src {
	readyState = 0
	closed = false
	onopen: (() => void) | null = null
	onerror: (() => void) | null = null
	handlers: Record<string, ((e: { data: string }) => void)[]> = {}
	constructor(public url: string) {}
	addEventListener(t: string, cb: (e: { data: string }) => void) {
		;(this.handlers[t] ??= []).push(cb)
	}
	close() {
		this.closed = true
	}
	emit(t: string, d: unknown) {
		this.handlers[t]?.forEach((cb) => cb({ data: typeof d === 'string' ? d : JSON.stringify(d) }))
	}
}
const made: Src[] = []
const factory: SourceFactory = (url) => {
	const s = new Src(url)
	made.push(s)
	return s as never
}
const d1 = { id: 'd1', hardwareId: 'md-34B7DA01ABCD', name: 'Meta', online: true, lastSeenAt: '2026-01-01T00:00:00Z' }

beforeEach(() => {
	made.length = 0
	vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

test('abre /api/v1/stream; «live» solo llega con el snapshot, no con la conexión', () => {
	const store = new LiveStore(factory)
	store.start()
	expect(made[0]!.url).toBe(STREAM_URL)
	expect(store.getSnapshot()).toMatchObject({ status: 'connecting', connection: 'reconnecting', ready: false })
	made[0]!.onopen?.()
	expect(store.getSnapshot().connection).toBe('reconnecting')
	made[0]!.emit('snapshot', { displays: [d1] })
	expect(store.getSnapshot()).toMatchObject({ status: 'live', connection: 'live', ready: true })
	expect(store.find('d1')?.name).toBe('Meta')
	// también por el identificador de la placa, sin mirar mayúsculas
	expect(store.find('MD-34b7da01abcd')?.id).toBe('d1')
})

test('presence, info, template y alert actualizan la ficha; deleted la quita', () => {
	const store = new LiveStore(factory)
	store.start()
	made[0]!.emit('snapshot', { displays: [d1] })
	made[0]!.emit('presence', { displayId: 'd1', online: false, at: '2026-01-01T00:05:00Z', reason: 'timeout' })
	expect(store.find('d1')).toMatchObject({ online: false, lastSeenAt: '2026-01-01T00:05:00Z', reason: 'timeout' })
	made[0]!.emit('presence', {
		displayId: 'd1',
		online: true,
		at: '2026-01-01T00:06:00Z',
		connectedSince: '2026-01-01T00:06:00Z',
	})
	expect(store.find('d1')).toMatchObject({ online: true, connectedSince: '2026-01-01T00:06:00Z' })
	expect(store.find('d1')?.reason).toBeUndefined()
	made[0]!.emit('info', { displayId: 'd1', rssi: -70, heap: 90000 })
	made[0]!.emit('template', { displayId: 'd1', templateId: 'reloj', rev: 'abc' })
	made[0]!.emit('alert', {
		displayId: 'd1',
		code: 'low_signal',
		level: 'warn',
		msg: 'WiFi débil',
		at: '2026-01-01T00:07:00Z',
	})
	expect(store.find('d1')).toMatchObject({
		rssi: -70,
		templateId: 'reloj',
		rev: 'abc',
		info: { heap: 90000 },
		lastAlert: { code: 'low_signal' },
	})
	made[0]!.emit('deleted', { displayId: 'd1' })
	expect(store.find('d1')).toBeUndefined()
})

test('subscribe(displayId, tipo, cb): por id, por md-… o «*», y se da de baja', () => {
	const store = new LiveStore(factory)
	store.start()
	made[0]!.emit('snapshot', { displays: [d1, { ...d1, id: 'd2', hardwareId: 'md-000000000002' }] })
	const byId = vi.fn()
	const byHw = vi.fn()
	const all = vi.fn()
	const off = store.subscribe('d1', 'event', byId)
	store.subscribe('md-34b7da01abcd', 'event', byHw)
	store.subscribe('*', '*', all)
	const e = { displayId: 'd1', name: 'btn', data: { n: 1 }, at: 'x', id: 7 }
	made[0]!.emit('event', e)
	made[0]!.emit('event', { ...e, displayId: 'd2' })
	expect(byId).toHaveBeenCalledTimes(1)
	expect(byId).toHaveBeenCalledWith(e)
	expect(byHw).toHaveBeenCalledTimes(1)
	expect(all).toHaveBeenCalledWith(expect.objectContaining({ displayId: 'd2' }), 'event')
	off()
	made[0]!.emit('event', e)
	expect(byId).toHaveBeenCalledTimes(1)
})

test('si el enlace cae: reconnecting y datos no frescos; el siguiente snapshot lo recupera', () => {
	const store = new LiveStore(factory)
	store.start()
	made[0]!.emit('snapshot', { displays: [d1] })
	made[0]!.onerror?.()
	expect(store.getSnapshot()).toMatchObject({ status: 'reconnecting', connection: 'reconnecting', ready: false })
	// el navegador reintenta solo (CONNECTING): no abrimos otro
	vi.advanceTimersByTime(60_000)
	expect(made).toHaveLength(1)
	made[0]!.emit('snapshot', { displays: [{ ...d1, online: false }] })
	expect(store.getSnapshot()).toMatchObject({ status: 'live', ready: true })
	expect(store.find('d1')?.online).toBe(false)
})

test('si el navegador desiste (CLOSED, p. ej. un 401), reabre con espera creciente', () => {
	const store = new LiveStore(factory)
	store.start()
	made[0]!.readyState = 2
	made[0]!.onerror?.()
	vi.advanceTimersByTime(999)
	expect(made).toHaveLength(1)
	vi.advanceTimersByTime(1)
	expect(made).toHaveLength(2)
	expect(made[0]!.closed).toBe(true)
	made[1]!.readyState = 2
	made[1]!.onerror?.()
	vi.advanceTimersByTime(1999)
	expect(made).toHaveLength(2)
	vi.advanceTimersByTime(1)
	expect(made).toHaveLength(3)
})

test('un mensaje roto o sin displayId no tumba el flujo', () => {
	const store = new LiveStore(factory)
	store.start()
	made[0]!.emit('snapshot', { displays: [d1] })
	made[0]!.emit('presence', '{no es json')
	made[0]!.emit('presence', { online: false })
	made[0]!.emit('snapshot', { displays: 'mal' })
	expect(store.find('d1')?.online).toBe(true)
	expect(store.getSnapshot().ready).toBe(true)
})

test('sin EventSource no hace nada y stop() lo deja todo en reposo', () => {
	const idle = new LiveStore(null)
	idle.start()
	expect(idle.getSnapshot().status).toBe('idle')
	const store = new LiveStore(factory)
	store.start()
	made[0]!.emit('snapshot', { displays: [d1] })
	store.stop()
	expect(made[0]!.closed).toBe(true)
	expect(store.getSnapshot()).toMatchObject({ status: 'idle', displays: {} })
})
