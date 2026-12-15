import { act, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { LiveProvider } from '../hooks/useLive'
import { FakeSource, live, stubEventSource } from '../test/live'
import { agoShort, ConnectionBadge } from './ConnectionBadge'

beforeEach(stubEventSource)
afterEach(() => vi.useRealTimers())

const withLive = (ui: React.ReactNode) =>
	render(
		<QueryClientProvider client={new QueryClient()}>
			<LiveProvider>{ui}</LiveProvider>
		</QueryClientProvider>,
	)

test('agoShort: momento, minutos, horas y días', () => {
	const now = Date.parse('2026-01-02T12:00:00Z')
	const at = (s: number) => new Date(now - s * 1000).toISOString()
	expect(agoShort(at(20), now)).toBe('hace un momento')
	expect(agoShort(at(180), now)).toBe('hace 3 min')
	expect(agoShort(at(2 * 3600), now)).toBe('hace 2 h')
	expect(agoShort(at(3 * 86400), now)).toBe('hace 3 d')
})

test('con los datos de la API: en línea, o sin conexión con «hace 3 min» que avanza solo', () => {
	vi.useFakeTimers({ now: Date.parse('2026-01-02T12:00:00Z') })
	const seen = '2026-01-02T11:57:00Z'
	const { rerender } = render(<ConnectionBadge online />)
	expect(screen.getByText('En línea')).toBeInTheDocument()
	rerender(<ConnectionBadge online={false} lastSeenAt={seen} />)
	expect(screen.getByText('Sin conexión')).toBeInTheDocument()
	expect(screen.getByText('· hace 3 min')).toBeInTheDocument()
	// sin recargar nada: el reloj interno lo repinta
	act(() => void vi.advanceTimersByTime(2 * 60_000))
	expect(screen.getByText('· hace 5 min')).toBeInTheDocument()
	// compact: sin el tiempo
	rerender(<ConnectionBadge online={false} lastSeenAt={seen} compact />)
	expect(screen.queryByText(/hace/)).not.toBeInTheDocument()
})

test('el flujo en vivo manda sobre la API; si cae el enlace, «Reconectando…» y jamás «En línea»', () => {
	withLive(<ConnectionBadge displayId="d1" online />)
	// aún sin snapshot: se usa la API (recién cargada)
	expect(screen.getByText('En línea')).toBeInTheDocument()
	FakeSource.last.emit('snapshot', {
		displays: [live({ online: false, lastSeenAt: new Date(Date.now() - 120_000).toISOString() })],
	})
	expect(screen.getByText('Sin conexión')).toBeInTheDocument()
	expect(screen.getByText('· hace 2 min')).toBeInTheDocument()
	FakeSource.last.emit('presence', { displayId: 'd1', online: true, at: new Date().toISOString() })
	expect(screen.getByText('En línea')).toBeInTheDocument()

	FakeSource.last.fail()
	expect(screen.getByText('Reconectando…')).toBeInTheDocument()
	expect(screen.queryByText('En línea')).not.toBeInTheDocument()
})
