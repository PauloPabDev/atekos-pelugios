import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test } from 'vitest'
import type { Display } from '@atekos/shared'
import { base, detail } from '../test/display'
import { FakeSource, live, stubEventSource } from '../test/live'
import { mockFetch, renderApp, user } from '../test/utils'

beforeEach(stubEventSource)

const now = new Date().toISOString()
const display: Display = {
	id: 'd1',
	deviceId: 'md-34B7DA01ABCD',
	name: 'Meta',
	activeTemplateId: 'inicio',
	online: true,
	lastSeenAt: null,
	createdAt: now,
	updatedAt: now,
}

test('sin pantallas: el hueco en la repisa, «Añadir una pantalla» y la oferta de la visita guiada', async () => {
	mockFetch({
		'GET /api/v1/auth/me': () => ({ body: user }),
		'GET /api/v1/displays': () => ({ body: [] }),
		'GET /api/v1/shared': () => ({ body: { invitations: [], displays: [], blocks: [] } }),
	})
	renderApp('/displays')

	expect(await screen.findByText(/Aquí van tus pantallas/)).toBeInTheDocument()
	expect(await screen.findByRole('complementary', { name: 'Visita guiada' })).toBeInTheDocument()
	await userEvent.click(screen.getByRole('button', { name: 'Saltar' }))
	expect(screen.queryByRole('complementary', { name: 'Visita guiada' })).not.toBeInTheDocument()

	await userEvent.click(screen.getByRole('link', { name: 'Añadir una pantalla' }))
	expect(await screen.findByRole('heading', { level: 1, name: 'Añadir pantalla' })).toBeInTheDocument()
	expect(screen.getAllByRole('listitem').filter((li) => /Paso \d de 3/.test(li.textContent ?? ''))).toHaveLength(3)
})

test('con una sola pantalla, / entra directo a ella: sus pestañas y la vuelta a la lista', async () => {
	mockFetch({
		'GET /api/v1/auth/me': () => ({ body: user }),
		'GET /api/v1/displays': () => ({ body: [display] }),
		'GET /api/v1/shared': () => ({ body: { invitations: [], displays: [], blocks: [] } }),
		[`GET ${base}`]: () => ({ body: detail }),
	})
	renderApp('/')

	const tabs = await screen.findByRole('navigation', { name: 'Secciones de «Meta»' })
	expect(within(tabs).getByRole('link', { name: 'En vivo' })).toHaveAttribute('aria-current', 'page')
	expect(screen.getByRole('link', { name: 'Mis pantallas' })).toHaveAttribute('href', '/displays')
})

test('cada pantalla se apoya en la repisa, con su estado en palabras', async () => {
	mockFetch({
		'GET /api/v1/auth/me': () => ({ body: user }),
		'GET /api/v1/displays': () => ({ body: [display] }),
		'GET /api/v1/shared': () => ({
			body: {
				invitations: [],
				displays: [{ id: 'p1', name: 'Mesa', owner: 'eva', permissions: [], paused: false }],
				blocks: [],
			},
		}),
		[`GET ${base}`]: () => ({ body: detail }),
	})
	renderApp('/displays')

	const meta = await screen.findByRole('link', { name: /^Meta/ })
	expect(meta).toHaveAttribute('href', '/displays/md-34B7DA01ABCD')
	expect(screen.getByRole('link', { name: /^Mesa/ })).toHaveAttribute('href', '/compartidas/p1')
	expect(screen.getByRole('link', { name: /^Mesa/ })).toHaveTextContent('De eva')

	// el flujo en vivo manda: se desconecta al instante, con su toast y su última alerta
	FakeSource.last.emit('snapshot', { displays: [live({ id: 'd1' })] })
	expect(meta).toHaveTextContent('En vivo')
	FakeSource.last.emit('presence', { displayId: 'd1', online: false, at: new Date().toISOString(), reason: 'timeout' })
	expect(meta).toHaveTextContent('Sin conexión')
	expect(screen.getByText('Meta se ha desconectado')).toBeInTheDocument()
	FakeSource.last.emit('alert', {
		displayId: 'd1',
		code: 'low_signal',
		level: 'warn',
		msg: 'WiFi débil (-84 dBm)',
		at: new Date().toISOString(),
	})
	expect(meta).toHaveTextContent('WiFi débil')
})

test('con muchas pantallas, todas en el mismo estante', async () => {
	const many = Array.from({ length: 7 }, (_, i) => ({ ...display, id: `d${i}`, name: `P${i}`, deviceId: `md-${i}` }))
	mockFetch({
		'GET /api/v1/auth/me': () => ({ body: user }),
		'GET /api/v1/displays': () => ({ body: many }),
		...Object.fromEntries(many.map((d) => [`GET /api/v1/displays/${d.deviceId}`, () => ({ body: detail })])),
	})
	renderApp('/displays')

	const list = await screen.findByRole('list', { name: 'Pantallas' })
	expect(within(list).getAllByRole('link')).toHaveLength(7)
})

test('sin enlace con el servidor: banner «Sin conexión con el servidor» y ninguna pantalla se da por en vivo', async () => {
	mockFetch({
		'GET /api/v1/auth/me': () => ({ body: user }),
		'GET /api/v1/displays': () => ({ body: [display] }),
		[`GET ${base}`]: () => ({ body: detail }),
	})
	renderApp('/displays')
	await screen.findByRole('link', { name: /^Meta/ })
	FakeSource.last.emit('snapshot', { displays: [live({ id: 'd1' })] })

	FakeSource.last.fail()
	expect(screen.getByText(/Sin conexión con el servidor/)).toBeInTheDocument()
	expect(screen.queryByText(/en vivo/i)).not.toBeInTheDocument()

	// vuelve el enlace y con él el snapshot
	FakeSource.last.emit('snapshot', { displays: [live({ id: 'd1' })] })
	expect(screen.queryByText(/Sin conexión con el servidor/)).not.toBeInTheDocument()
})
