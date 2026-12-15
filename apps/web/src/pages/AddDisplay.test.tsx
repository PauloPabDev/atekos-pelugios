import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test } from 'vitest'
import type { Display } from '@atekos/shared'
import { FakeSource, stubEventSource } from '../test/live'
import { mockFetch, renderApp, user } from '../test/utils'

beforeEach(stubEventSource)

const now = new Date().toISOString()
const created: Display = {
	id: crypto.randomUUID(),
	deviceId: 'md-34B7DA01ABCD',
	name: 'Meta',
	activeTemplateId: 'inicio',
	online: false,
	lastSeenAt: null,
	createdAt: now,
	updatedAt: now,
}

test('las tres etapas de la placa, y espera su vinculación', async () => {
	mockFetch({ 'GET /api/v1/auth/me': () => ({ body: user }) })
	renderApp('/anadir')
	expect(await screen.findByRole('heading', { name: 'Conecta tu móvil a la pantalla' })).toBeInTheDocument()
	expect(screen.getByRole('heading', { name: 'Elige tu WiFi' })).toBeInTheDocument()
	expect(screen.getByRole('heading', { name: 'Escanea el código de vincular' })).toBeInTheDocument()
	expect(screen.getByText(/Sin conexión con el servidor: aun así/)).toBeInTheDocument()
	FakeSource.last.emit('snapshot', { displays: [] })
	expect(screen.getByText(/Esperando a tu pantalla/)).toBeInTheDocument()
})

test('al llegar `claimed` por SSE celebra y navega a la pantalla nueva', async () => {
	mockFetch({
		'GET /api/v1/auth/me': () => ({ body: user }),
		'GET /api/v1/displays': () => ({ body: [{ ...created, id: 'd9', deviceId: 'md-AAAAAAAAAAAA', name: 'Cocina' }] }),
	})
	renderApp('/anadir')
	await screen.findByRole('heading', { level: 1, name: 'Añadir pantalla' })
	FakeSource.last.emit('snapshot', { displays: [] })
	FakeSource.last.emit('claimed', { displayId: 'd9', deviceId: 'md-aaaaaaaaaaaa' })

	expect(await screen.findByRole('heading', { name: '¡Pantalla vinculada!' })).toBeInTheDocument()
	expect(screen.getByText(/Cocina ya es tuya/)).toBeInTheDocument()
})

test('vía avanzada plegada: registra con el id en mayúsculas y va a crear su clave', async () => {
	const fetch = mockFetch({
		'GET /api/v1/auth/me': () => ({ body: user }),
		'POST /api/v1/displays': () => ({ status: 201, body: created }),
		'GET /api/v1/tokens': () => ({ body: [] }),
		'GET /api/v1/devices': () => ({ body: [] }),
		'GET /api/v1/displays': () => ({ body: [created] }),
	})
	renderApp('/anadir')

	await userEvent.click(await screen.findByText('Tengo un token / servidor propio'))
	await userEvent.type(screen.getByLabelText('Identificador de la pantalla'), 'md-34b7da01abcd')
	await userEvent.type(screen.getByLabelText('Nombre'), 'Meta')
	await userEvent.click(screen.getByRole('button', { name: 'Registrar y crear su clave' }))

	expect(fetch).toHaveBeenCalledWith(
		'/api/v1/displays',
		expect.objectContaining({ method: 'POST', body: JSON.stringify({ deviceId: 'md-34B7DA01ABCD', name: 'Meta' }) }),
	)
	expect(await screen.findByRole('heading', { level: 1, name: 'Claves de acceso' })).toBeInTheDocument()
	await waitFor(() => expect(screen.getByLabelText('display:connect')).toBeChecked())
})

test('un identificador con formato inválido no se envía', async () => {
	const fetch = mockFetch({ 'GET /api/v1/auth/me': () => ({ body: user }) })
	renderApp('/anadir')
	await userEvent.click(await screen.findByText('Tengo un token / servidor propio'))
	const input = screen.getByLabelText('Identificador de la pantalla')
	await userEvent.type(input, 'md-123')
	await userEvent.type(screen.getByLabelText('Nombre'), 'Meta')
	await userEvent.click(screen.getByRole('button', { name: 'Registrar y crear su clave' }))
	expect(input).toBeInvalid()
	expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
})
