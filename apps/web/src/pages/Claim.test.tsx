import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { mockFetch, renderApp, user } from '../test/utils'

const code = 'AbC_dEf-1234567890xyzQ'
const claim = (extra = {}) => ({
	deviceId: 'md-34b7da01abcd',
	shortId: 'ABCD',
	fw: '2.4.0',
	expiresAt: new Date(Date.now() + 20 * 60_000).toISOString(),
	takeover: false,
	...extra,
})
const unauthorized = { status: 401, body: { error: 'unauthorized', message: 'sin sesión' } }
const url = `/api/v1/claims/${code}`
const display = {
	id: 'x1',
	deviceId: 'md-34B7DA01ABCD',
	name: 'Cocina',
	activeTemplateId: 'inicio',
	online: false,
	lastSeenAt: null,
	createdAt: '',
	updatedAt: '',
}

test('sin sesión: «Vincula tu pantalla» con Crear cuenta / Ya tengo cuenta que vuelven a /v/:code', async () => {
	mockFetch({ 'GET /api/v1/auth/me': () => unauthorized, [`GET ${url}`]: () => ({ body: claim() }) })
	renderApp(`/v/${code}`)

	expect(await screen.findByRole('heading', { name: 'Vincula tu pantalla' })).toBeInTheDocument()
	expect(screen.getByText('ABCD')).toBeInTheDocument()
	const back = encodeURIComponent(`/v/${code}`)
	expect(screen.getByRole('link', { name: 'Crear cuenta' })).toHaveAttribute('href', `/register?next=${back}`)
	expect(screen.getByRole('link', { name: 'Ya tengo cuenta' })).toHaveAttribute('href', `/login?next=${back}`)
})

test('con sesión: pone nombre, vincula y va a la pantalla nueva', async () => {
	const fetch = mockFetch({
		'GET /api/v1/auth/me': () => ({ body: user }),
		[`GET ${url}`]: () => ({ body: claim() }),
		[`POST ${url}`]: () => ({ status: 201, body: { display } }),
		'GET /api/v1/displays': () => ({ body: [display] }),
		'GET /api/v1/displays/md-34B7DA01ABCD': () => ({ status: 404, body: { error: 'not_found' } }),
	})
	renderApp(`/v/${code}`)

	const name = await screen.findByLabelText('Nombre de la pantalla')
	expect(name).toHaveAttribute('placeholder', 'Pantalla ABCD')
	await userEvent.type(name, 'Cocina')
	await userEvent.click(screen.getByRole('button', { name: 'Vincular' }))

	expect(fetch).toHaveBeenCalledWith(
		url,
		expect.objectContaining({ method: 'POST', body: JSON.stringify({ name: 'Cocina' }) }),
	)
	// navegó al detalle (Web B): la cabecera de «Pantalla» ya no es la página de vincular
	expect(await screen.findByRole('link', { name: 'Volver a mis pantallas' })).toBeInTheDocument()
	expect(screen.queryByRole('button', { name: 'Vincular' })).not.toBeInTheDocument()
})

test('sin nombre, no manda ninguno (la API pone «Pantalla ABCD»)', async () => {
	const fetch = mockFetch({
		'GET /api/v1/auth/me': () => ({ body: user }),
		[`GET ${url}`]: () => ({ body: claim() }),
		[`POST ${url}`]: () => ({ status: 409, body: { error: 'claim_used' } }),
	})
	renderApp(`/v/${code}`)
	await userEvent.click(await screen.findByRole('button', { name: 'Vincular' }))
	expect(fetch).toHaveBeenCalledWith(url, expect.objectContaining({ method: 'POST', body: '{}' }))
	// usado
	expect(await screen.findByRole('alert')).toHaveTextContent('Este código ya se usó')
})

test('caducado (404): dice que mire la pantalla, que ya muestra un QR nuevo', async () => {
	mockFetch({
		'GET /api/v1/auth/me': () => ({ body: user }),
		[`GET ${url}`]: () => ({ status: 404, body: { error: 'not_found' } }),
	})
	renderApp(`/v/${code}`)
	expect(await screen.findByRole('alert')).toHaveTextContent('Vuelve a mirar tu pantalla: ya muestra un QR nuevo')
	expect(screen.getByRole('link', { name: 'Ir a mis pantallas' })).toBeInTheDocument()
})

test('caducado en el reloj: no deja vincular', async () => {
	mockFetch({
		'GET /api/v1/auth/me': () => ({ body: user }),
		[`GET ${url}`]: () => ({ body: claim({ expiresAt: new Date(Date.now() - 1000).toISOString() }) }),
	})
	renderApp(`/v/${code}`)
	expect(await screen.findByRole('alert')).toHaveTextContent('ya muestra un QR nuevo')
	expect(screen.queryByRole('button', { name: 'Vincular' })).not.toBeInTheDocument()
})

test('de otra cuenta (409 owned_by_other), sesión caducada (401) y servidor caído', async () => {
	let reply: { status: number; body: unknown } = { status: 409, body: { error: 'owned_by_other' } }
	mockFetch({
		'GET /api/v1/auth/me': () => ({ body: user }),
		[`GET ${url}`]: () => ({ body: claim({ takeover: true }) }),
		[`POST ${url}`]: () => reply,
	})
	renderApp(`/v/${code}`)
	// reintento de una pantalla que ya fue suya
	expect(await screen.findByRole('heading', { name: 'Recupera tu pantalla' })).toBeInTheDocument()

	await userEvent.click(screen.getByRole('button', { name: 'Vincular' }))
	expect(await screen.findByRole('alert')).toHaveTextContent('pertenece a otra cuenta')

	reply = { status: 401, body: { error: 'unauthorized' } }
	await userEvent.click(screen.getByRole('button', { name: 'Vincular' }))
	expect(await screen.findByText(/Tu sesión ha caducado/)).toBeInTheDocument()
	expect(screen.getByRole('link', { name: 'Entrar de nuevo' })).toHaveAttribute(
		'href',
		`/login?next=${encodeURIComponent(`/v/${code}`)}`,
	)

	reply = { status: 429, body: { error: 'rate_limited' } }
	await userEvent.click(screen.getByRole('button', { name: 'Vincular' }))
	expect(await screen.findByText(/Demasiados intentos/)).toBeInTheDocument()
})
