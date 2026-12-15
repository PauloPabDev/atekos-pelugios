import { act } from '@testing-library/react'
import { vi } from 'vitest'

// EventSource simulado: guarda cada instancia y deja emitir eventos y fallos a mano
export class FakeSource {
	static all: FakeSource[] = []
	static get last() {
		return FakeSource.all.at(-1)!
	}
	readyState = 0
	closed = false
	onopen: ((e: Event) => void) | null = null
	onerror: ((e: Event) => void) | null = null
	private handlers = new Map<string, ((e: MessageEvent<string>) => void)[]>()
	constructor(public url: string) {
		FakeSource.all.push(this)
	}
	addEventListener(type: string, cb: (e: MessageEvent<string>) => void) {
		this.handlers.set(type, [...(this.handlers.get(type) ?? []), cb])
	}
	close() {
		this.closed = true
		this.readyState = 2
	}
	/** el servidor manda un evento (data: JSON) */
	emit(type: string, data: unknown) {
		act(() => {
			this.readyState = 1
			this.handlers
				.get(type)
				?.forEach((cb) => cb({ data: typeof data === 'string' ? data : JSON.stringify(data) } as MessageEvent<string>))
		})
	}
	/** el enlace falla; `giveUp`: el navegador desiste (readyState CLOSED) */
	fail(giveUp = false) {
		act(() => {
			this.readyState = giveUp ? 2 : 0
			this.onerror?.(new Event('error'))
		})
	}
}

export function stubEventSource() {
	FakeSource.all = []
	vi.stubGlobal('EventSource', FakeSource)
}

export const live = (over: Record<string, unknown> = {}) => ({
	id: 'd1',
	hardwareId: 'md-34B7DA01ABCD',
	name: 'Meta',
	online: true,
	lastSeenAt: new Date().toISOString(),
	...over,
})
