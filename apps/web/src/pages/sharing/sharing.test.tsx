import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { mockFetch, renderApp, user } from '../../test/utils'

const me = { 'GET /api/v1/auth/me': () => ({ body: user }) }
const view = {
	id: 'p1',
	name: 'Mesa',
	owner: 'eva',
	isOwner: false,
	online: false,
	permissions: ['datos'],
	template: { id: 'nota', vars: { msg: 'hola', n: 1 }, layers: [{ id: 'base', items: [] }] },
	rev: 'r1',
	vars: { msg: 'hola', n: 1 },
	templates: [{ id: 'nota', enabled: true }],
	activity: [],
	linked: [],
}

describe('pantallas compartidas', () => {
	it('el invitado solo ve los controles de sus permisos y manda lo que cambió', async () => {
		let sent: unknown
		mockFetch({
			...me,
			'GET /api/v1/shared/p1': () => ({ body: view }),
			'GET /api/v1/shared/p1/assets': () => ({ body: {} }),
			'PATCH /api/v1/shared/p1/vars': (init) => {
				sent = JSON.parse(String(init?.body))
				return { status: 204 }
			},
		})
		renderApp('/compartidas/p1')
		const input = await screen.findByRole('textbox', { name: 'msg' })
		expect(screen.queryByText('Enviar un evento')).not.toBeInTheDocument()
		expect(screen.queryByText('Plantilla de esta pantalla')).not.toBeInTheDocument()
		await userEvent.clear(input)
		await userEvent.type(input, 'adiós')
		await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
		expect(sent).toEqual({ msg: 'adiós' })
	})

	it('la invitación dice qué se podrá hacer y se acepta', async () => {
		let body: unknown
		mockFetch({
			...me,
			'GET /api/v1/shared': () => ({
				body: {
					invitations: [{ id: 'p1', name: 'Mesa', owner: 'eva', permissions: ['mensajes'], link: false }],
					displays: [],
					blocks: [],
				},
			}),
			'POST /api/v1/shared/p1/accept': (init) => {
				body = JSON.parse(String(init?.body))
				return { status: 204 }
			},
		})
		renderApp('/compartidas')
		expect(await screen.findByText(/Podrás: ver, enviar eventos/)).toBeInTheDocument()
		await userEvent.click(screen.getByRole('button', { name: 'Aceptar' }))
		expect(body).toEqual({})
	})
})
