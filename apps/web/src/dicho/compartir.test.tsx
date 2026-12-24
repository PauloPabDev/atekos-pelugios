import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test } from 'vitest'
import { base, detail, mockDisplay, page } from '../test/display'
import { stubEventSource } from '../test/live'
import { mockFetch, renderApp, user } from '../test/utils'

beforeEach(() => {
	stubEventSource()
	localStorage.clear()
})

test('invitar es una frase: se escribe el usuario y se prenden los permisos', async () => {
	let sent: unknown
	mockDisplay({
		[`GET ${base}`]: () => ({ body: { ...detail, protocol: 2, templates: [], vars: {}, assets: [] } }),
		[`GET ${base}/members`]: () => ({ body: { members: [], paused: false, activity: [] } }),
		'GET /api/v1/links': () => ({ body: [] }),
		[`POST ${base}/members`]: (init) => {
			sent = JSON.parse(String(init?.body))
			return { status: 201, body: {} }
		},
	})
	renderApp(`${page}/compartir`)

	await userEvent.type(await screen.findByRole('textbox', { name: 'Nombre de usuario' }), 'eva')
	expect(screen.getByRole('button', { name: 'cambiar los datos' })).toHaveAttribute('aria-pressed', 'true')
	await userEvent.click(screen.getByRole('button', { name: 'cambiar la plantilla' }))
	await userEvent.click(screen.getByRole('button', { name: 'Invitar' }))
	await waitFor(() => expect(sent).toEqual({ username: 'eva', permissions: ['datos', 'plantillas'], link: false }))
	expect(await screen.findByText('Invitación enviada a eva.')).toBeInTheDocument()
})

const view = {
	id: 'p1',
	name: 'Mesa',
	owner: 'ana',
	isOwner: false,
	online: true,
	rev: '1',
	permissions: ['datos'],
	paused: false,
	template: { id: 'inicio', vars: { msg: 'hola' }, layers: [] },
	vars: { msg: 'hola' },
	templates: [{ id: 'inicio', enabled: true }],
	activity: [],
	linked: [],
}
const guest = () => ({
	'GET /api/v1/auth/me': () => ({ body: user }),
	'GET /api/v1/shared/p1': () => ({ body: view }),
	'GET /api/v1/shared/p1/assets': () => ({ body: {} }),
})

test('al aceptar una invitación se ve la pantalla con una visita que se puede saltar y no vuelve', async () => {
	let accepted = false
	mockFetch({
		...guest(),
		'GET /api/v1/shared': () => ({
			body: {
				invitations: accepted ? [] : [{ id: 'p1', name: 'Mesa', owner: 'ana', permissions: ['datos'], link: false }],
				displays: [],
				blocks: [],
			},
		}),
		'POST /api/v1/shared/p1/accept': () => {
			accepted = true
			return { status: 204 }
		},
	})
	renderApp('/compartidas')

	await userEvent.click(await screen.findByRole('button', { name: 'Aceptar' }))
	expect(await screen.findByRole('group', { name: 'Visita guiada: 1 de 2' })).toHaveTextContent(
		'Arriba ves lo mismo que muestra tu pantalla.',
	)
	await userEvent.click(screen.getByRole('button', { name: 'Seguir' }))
	await userEvent.click(screen.getByRole('button', { name: 'Saltar' }))
	expect(screen.queryByRole('group', { name: /Visita guiada/ })).not.toBeInTheDocument()
	expect(localStorage.getItem('atekos-guia')).toBeNull()
})

test('quien no es dueño ve de quién es, qué puede y cómo salir', async () => {
	mockFetch(guest())
	renderApp('/compartidas/p1/compartir')

	expect(await screen.findByText('Es de ana y la usas tú.')).toBeInTheDocument()
	expect(screen.getByText('Puedes cambiar los datos.')).toBeInTheDocument()
	expect(screen.getByRole('button', { name: 'Salir de esta pantalla' })).toBeInTheDocument()
})
