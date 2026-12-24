import { screen, waitFor } from '@testing-library/react'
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
		const input = await screen.findByRole('textbox', { name: 'Msg' })
		// sin permiso de plantillas no hay botón para cambiarla
		expect(screen.queryByRole('link', { name: 'Cambiar plantilla' })).not.toBeInTheDocument()
		await userEvent.clear(input)
		await userEvent.type(input, 'adiós')
		await waitFor(() => expect(sent).toEqual({ msg: 'adiós' }), { timeout: 3000 })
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
		expect(
			await screen.findByText(
				(_, el) => el?.tagName === 'P' && el.textContent === 'eva te invita a «Mesa». Podrás mandar eventos.',
			),
		).toBeInTheDocument()
		await userEvent.click(screen.getByRole('button', { name: 'Aceptar' }))
		expect(body).toEqual({})
	})
})

describe('enlaces', () => {
	it('crea un enlace entre una pantalla tuya y una compartida, y pone la plantilla solo en la tuya', async () => {
		const calls: string[] = []
		let created: unknown
		const mine = { id: 'a1', deviceId: 'md-000000000001', name: 'Sala', protocol: 2 }
		const link = {
			id: 'l1',
			name: 'Nosotros dos',
			kind: 'latido',
			event: 'latido',
			owner: 'ana',
			isOwner: true,
			paused: false,
			displays: [
				{ id: 'a1', name: 'Sala', owner: 'ana', mine: true },
				{ id: 'b1', name: 'Escritorio', owner: 'eva', mine: false },
			],
		}
		mockFetch({
			...me,
			'GET /api/v1/links': () => ({ body: created ? [link] : [] }),
			'GET /api/v1/displays': () => ({ body: [mine] }),
			'GET /api/v1/shared': () => ({
				body: {
					invitations: [],
					displays: [{ id: 'b1', name: 'Escritorio', owner: 'eva', permissions: ['mensajes'], paused: false }],
				},
			}),
			'POST /api/v1/links': (init) => {
				created = JSON.parse(String(init?.body))
				return { status: 201, body: link }
			},
			'PUT /api/v1/links/scene': (init) => {
				calls.push(String(init?.body))
				return { body: { templateId: 'enlace-latido' } }
			},
		})
		renderApp('/enlaces')

		expect(await screen.findByText('Aún no hay enlaces')).toBeInTheDocument()
		await userEvent.type(screen.getByRole('textbox', { name: 'Nombre' }), 'Nosotros dos')
		await userEvent.click(screen.getByRole('radio', { name: /Latido/ }))
		await userEvent.click(await screen.findByRole('checkbox', { name: /Sala/ }))
		await userEvent.click(screen.getByRole('checkbox', { name: /Escritorio/ }))
		await userEvent.click(screen.getByRole('button', { name: 'Crear enlace' }))

		expect(await screen.findByText('Nosotros dos')).toBeInTheDocument()
		expect(created).toEqual({ name: 'Nosotros dos', kind: 'latido', displays: ['a1', 'b1'] })
		expect(calls.map((c) => JSON.parse(c))).toEqual([{ display: 'a1', kind: 'latido' }])
	})
})
