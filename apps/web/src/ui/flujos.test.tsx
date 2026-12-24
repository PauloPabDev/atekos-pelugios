// Compartir, el invitado y la visita guiada
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test } from 'vitest'
import { base, detail, mockDisplay, page } from '../test/display'
import { stubEventSource } from '../test/live'
import { mockFetch, renderApp, user } from '../test/utils'

beforeEach(() => {
	stubEventSource()
	localStorage.clear()
})

const own = { ...detail, protocol: 2, templates: [], vars: {}, assets: [], template: { id: 'inicio', layers: [] } }

test('compartir: invitar con permisos, cambiarlos en la hoja y quitar a la persona', async () => {
	let invited: unknown
	let changed: unknown
	let removed = false
	mockDisplay({
		[`GET ${base}`]: () => ({ body: own }),
		[`GET ${base}/members`]: () => ({
			body: {
				members: [{ userId: 'u2', username: 'camila', status: 'active', permissions: ['datos'] }],
				paused: false,
				activity: [],
			},
		}),
		'GET /api/v1/links': () => ({ body: [] }),
		[`POST ${base}/members`]: (init) => {
			invited = JSON.parse(String(init?.body))
			return { status: 201, body: {} }
		},
		[`PUT ${base}/members/u2`]: (init) => {
			changed = JSON.parse(String(init?.body))
			return { status: 204 }
		},
		[`PATCH ${base}/members/u2`]: (init) => {
			changed = JSON.parse(String(init?.body))
			return { status: 204 }
		},
		[`DELETE ${base}/members/u2`]: () => {
			removed = true
			return { status: 204 }
		},
	})
	renderApp(`${page}/compartir`)

	await userEvent.type(await screen.findByRole('textbox', { name: 'Su nombre de usuario' }), 'eva')
	expect(screen.getByRole('switch', { name: 'Cambiar las variables' })).toHaveAttribute('aria-checked', 'true')
	await userEvent.click(screen.getByRole('switch', { name: 'Cambiar la plantilla' }))
	await userEvent.click(screen.getByRole('button', { name: 'Invitar' }))
	await waitFor(() => expect(invited).toEqual({ username: 'eva', permissions: ['datos', 'plantillas'], link: false }))
	expect(await screen.findByText('Invitación enviada a eva.')).toBeInTheDocument()

	await userEvent.click(screen.getByRole('button', { name: 'Cambiar permisos de camila' }))
	const sheet = screen.getByRole('dialog', { name: 'Qué puede hacer camila' })
	await userEvent.click(within(sheet).getByRole('switch', { name: 'Mandar eventos: camila' }))
	await waitFor(() => expect(changed).toEqual({ permissions: ['datos', 'mensajes'] }))
	await userEvent.click(within(sheet).getByRole('button', { name: 'Quitar a camila' }))
	await waitFor(() => expect(removed).toBe(true))
})

const view = {
	id: 'p1',
	name: 'Mesa',
	owner: 'ana',
	isOwner: false,
	online: true,
	rev: '1',
	permissions: ['datos', 'plantillas'],
	template: { id: 'inicio', vars: { msg: 'hola' }, layers: [] },
	vars: { msg: 'hola' },
	templates: [{ id: 'inicio', enabled: true }],
	activity: [],
	linked: [],
}
const guest = () => ({
	'GET /api/v1/auth/me': () => ({ body: user }),
	'GET /api/v1/displays': () => ({ body: [] }),
	'GET /api/v1/shared/p1': () => ({ body: view }),
	'GET /api/v1/shared/p1/assets': () => ({ body: {} }),
})

test('quien no es dueño ve de quién es y qué puede, y salir pregunta antes', async () => {
	let left = false
	mockFetch({
		...guest(),
		'DELETE /api/v1/shared/p1': () => {
			left = true
			return { status: 204 }
		},
	})
	renderApp('/compartidas/p1/compartir')

	expect(await screen.findByText('Puedes cambiar las variables y cambiar la plantilla')).toBeInTheDocument()
	await userEvent.click(screen.getByRole('button', { name: 'Salir de esta pantalla' }))
	expect(left).toBe(false)
	await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Salir' }))
	await waitFor(() => expect(left).toBe(true))
})

test('al aceptar una invitación la visita va directa a la plantilla, y saltada no vuelve', async () => {
	let accepted = false
	mockFetch({
		...guest(),
		'GET /api/v1/shared': () => ({
			body: {
				invitations: accepted
					? []
					: [{ id: 'p1', name: 'Mesa', owner: 'ana', permissions: ['plantillas'], link: false }],
				displays: [],
				blocks: [],
			},
		}),
		'POST /api/v1/shared/p1/accept': () => {
			accepted = true
			return { status: 204 }
		},
	})
	renderApp('/displays')

	await userEvent.click(await screen.findByRole('button', { name: 'Aceptar' }))
	const guide = await screen.findByRole('complementary', { name: 'Visita guiada' })
	expect(guide).toHaveTextContent('paso 2 de 3')
	await waitFor(() => expect(guide).toHaveTextContent('Toca «Cambiar plantilla».'))
	expect(document.body.dataset.guia).toBe('plantilla')
	await userEvent.click(within(guide).getByRole('button', { name: 'Saltar' }))
	expect(screen.queryByRole('complementary', { name: 'Visita guiada' })).not.toBeInTheDocument()
	expect(localStorage.getItem('atekos-guia')).toBe('no')
})

test('la visita guiada lleva de añadir la pantalla a ponerle una plantilla', async () => {
	let screens: unknown[] = []
	mockDisplay({
		'GET /api/v1/displays': () => ({ body: screens }),
		'GET /api/v1/shared': () => ({ body: { invitations: [], displays: [], blocks: [] } }),
		'GET /api/v1/library': () => ({ body: [] }),
		[`GET ${base}`]: () => ({ body: own }),
		[`GET ${base}/members`]: () => ({ body: { members: [], paused: false, activity: [] } }),
		[`GET ${base}/templates/inicio/docs`]: () => ({ body: { templateId: 'inicio', instructions: '' } }),
		[`PUT ${base}/template`]: () => ({ body: {} }),
	})
	renderApp('/displays')

	await userEvent.click(await screen.findByRole('button', { name: 'Empezar' }))
	const guide = () => screen.getByRole('complementary', { name: 'Visita guiada' })
	expect(guide()).toHaveTextContent('paso 1 de 3')
	expect(guide()).toHaveTextContent('Toca «Añadir una pantalla».')
	await userEvent.click(screen.getByRole('link', { name: 'Añadir una pantalla' }))
	expect(guide()).toHaveTextContent('sigue sus tres códigos QR')

	// la pantalla aparece: sigue con la plantilla
	screens = [own]
	await userEvent.click(screen.getByRole('link', { name: 'Mis pantallas' }))
	await waitFor(() => expect(guide()).toHaveTextContent('paso 2 de 3'))
	expect(guide()).toHaveTextContent('Abre tu pantalla')
})

test('sin sesión, la portada invita a crear la cuenta', async () => {
	mockFetch({ 'GET /api/v1/auth/me': () => ({ status: 401, body: { error: 'unauthorized', message: 'sin sesión' } }) })
	renderApp('/')

	expect(await screen.findByRole('link', { name: 'Crear mi cuenta' })).toHaveAttribute('href', '/register')
	expect(screen.getByRole('link', { name: 'Entrar' })).toHaveAttribute('href', '/login')
})
