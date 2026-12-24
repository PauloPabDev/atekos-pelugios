import { act, render, renderHook, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { ToastProvider } from '../components/Toasts'
import { FakeSource, live, stubEventSource } from '../test/live'
import { LiveProvider, useLive, useLiveDisplay, useLiveEvents } from './useLive'

beforeEach(stubEventSource)

function wrapper(qc = new QueryClient()) {
	return ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={qc}>
			<ToastProvider>
				<LiveProvider>{children}</LiveProvider>
			</ToastProvider>
		</QueryClientProvider>
	)
}

test('useLive: connecting → live con el snapshot → reconnecting si cae; abre un solo EventSource', () => {
	const { result } = renderHook(() => useLive(), { wrapper: wrapper() })
	expect(FakeSource.all).toHaveLength(1)
	expect(FakeSource.last.url).toBe('/api/v1/stream')
	expect(result.current).toMatchObject({ status: 'connecting', connection: 'reconnecting', ready: false })

	FakeSource.last.emit('snapshot', { displays: [live()] })
	expect(result.current).toMatchObject({ status: 'live', connection: 'live', ready: true })
	expect(result.current.displays.map((d) => d.name)).toEqual(['Meta'])

	FakeSource.last.fail()
	expect(result.current.connection).toBe('reconnecting')
	expect(result.current.status).toBe('reconnecting')
})

test('useLiveDisplay sigue la pantalla por id o por md-… y se repinta con cada presencia', () => {
	const { result } = renderHook(() => ({ a: useLiveDisplay('d1'), b: useLiveDisplay('md-34b7da01abcd') }), {
		wrapper: wrapper(),
	})
	expect(result.current.a).toBeUndefined()
	FakeSource.last.emit('snapshot', { displays: [live()] })
	expect(result.current.a?.online).toBe(true)
	expect(result.current.b?.id).toBe('d1')
	FakeSource.last.emit('presence', { displayId: 'd1', online: false, at: '2026-01-01T00:00:00Z', reason: 'closed' })
	expect(result.current.a).toMatchObject({ online: false, reason: 'closed' })
})

test('useLiveEvents entrega eventos y alertas de esa pantalla, no las de otras', () => {
	const cb = vi.fn()
	renderHook(() => useLiveEvents('d1', 'alert', cb), { wrapper: wrapper() })
	const alert = { displayId: 'd1', code: 'low_signal', level: 'warn', msg: 'WiFi débil', at: 'x' }
	FakeSource.last.emit('alert', alert)
	FakeSource.last.emit('alert', { ...alert, displayId: 'd2' })
	expect(cb).toHaveBeenCalledTimes(1)
	expect(cb).toHaveBeenCalledWith(alert)
})

test('toasts: se conecta, se desconecta y llega una alerta (pero no por el snapshot inicial)', () => {
	render(<div />, { wrapper: wrapper() })
	FakeSource.last.emit('snapshot', { displays: [live({ online: false })] })
	expect(screen.queryByRole('status')).not.toBeInTheDocument()
	FakeSource.last.emit('presence', { displayId: 'd1', online: true, at: 'x' })
	expect(screen.getByRole('status')).toHaveTextContent('Meta se ha conectado')
	FakeSource.last.emit('presence', { displayId: 'd1', online: true, at: 'x' }) // sin cambio: nada nuevo
	FakeSource.last.emit('presence', { displayId: 'd1', online: false, at: 'x' })
	FakeSource.last.emit('alert', { displayId: 'd1', code: 'low_memory', level: 'error', msg: 'Poca memoria', at: 'x' })
	const all = screen.getAllByRole('status').map((s) => s.textContent)
	expect(all).toHaveLength(2)
	expect(all[1]).toContain('Meta se ha desconectado')
	// un error interrumpe (role=alert) y no se va solo
	expect(screen.getByRole('alert')).toHaveTextContent('Poca memoria')
	act(() => void 0)
})

test('template y vars refrescan el detalle de esa pantalla (con un respiro entre recargas)', () => {
	vi.useFakeTimers()
	const qc = new QueryClient()
	const spy = vi.spyOn(qc, 'invalidateQueries')
	render(<div />, { wrapper: wrapper(qc) })
	FakeSource.last.emit('snapshot', { displays: [live()] })
	spy.mockClear()
	FakeSource.last.emit('vars', { displayId: 'd1', keys: ['a'] })
	FakeSource.last.emit('vars', { displayId: 'd1', keys: ['b'] })
	FakeSource.last.emit('template', { displayId: 'd1', templateId: 'x', rev: 'r' })
	act(() => void vi.advanceTimersByTime(1000))
	// una recarga para las tres: el detalle del dueño y la vista de quien la comparte
	expect(spy.mock.calls.map(([f]) => f)).toEqual([
		{ queryKey: ['display', 'md-34B7DA01ABCD'] },
		{ queryKey: ['shared-view', 'd1'] },
	])
	vi.useRealTimers()
})
