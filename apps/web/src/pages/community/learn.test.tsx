import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { mockFetch, renderApp, user } from '../../test/utils'

const anonymous = { 'GET /api/v1/auth/me': () => ({ status: 401, body: { error: 'unauthorized' } }) }
const skills = [
	{ name: 'flujo-de-trabajo', title: 'Flujo de trabajo', description: 'Empieza por aquí' },
	{ name: 'juegos', title: 'Construir un videojuego', description: 'Bucle y colisiones' },
]
const pub = {
	id: 'p1',
	title: 'Flappy',
	description: '',
	tags: [],
	author: 'paulo',
	authorId: 'u1',
	template: { id: 'flappy', layers: [{ id: 'base', items: [] }] },
	hasAssets: false,
	version: 1,
	status: 'published',
	hidden: false,
	official: true,
	likes: 0,
	downloads: 0,
	inUse: 0,
	liked: false,
	mine: false,
	updatedAt: '2026-12-19T00:00:00Z',
}

describe('aprende', () => {
	it('las guías se ven sin cuenta y se leen en la web, sin HTML de la guía', async () => {
		mockFetch({
			...anonymous,
			'GET /api/v1/skills': () => ({ body: skills }),
			'GET /api/v1/skills/flujo-de-trabajo': () => ({
				text: '# Flujo de trabajo\n\nUsa **validate** y `get_display_state`.\n\n- uno\n- dos\n\n<script>alert(1)</script>',
			}),
		})
		renderApp('/aprende')
		expect(await screen.findByRole('heading', { name: 'Aprende' })).toBeInTheDocument()
		await userEvent.click(await screen.findByRole('link', { name: /Flujo de trabajo/ }))
		expect(await screen.findByRole('heading', { name: 'Flujo de trabajo' })).toBeInTheDocument()
		expect(screen.getByText('validate').tagName).toBe('B')
		expect(screen.getByText('get_display_state').tagName).toBe('CODE')
		expect(screen.getByText('<script>alert(1)</script>')).toBeInTheDocument() // como texto
		expect(document.querySelector('script')).toBeNull()
		expect(screen.getByRole('link', { name: /Siguiente: Construir un videojuego/ })).toBeInTheDocument()
	})
})

describe('galería', () => {
	it('las oficiales llevan sello y Remezclar abre tu copia para editarla', async () => {
		const item = { ...pub, id: 'l1', publicationId: 'p1', assets: {} }
		mockFetch({
			'GET /api/v1/auth/me': () => ({ body: user }),
			'GET /api/v1/community/p1': () => ({
				body: { ...pub, howto: '', githubUrl: null, skill: null, assets: {}, remixOf: null, comments: [] },
			}),
			'POST /api/v1/community/p1/install': () => ({ body: item }),
			'GET /api/v1/library/l1': () => ({ body: item }),
			'GET /api/v1/displays': () => ({ body: [] }),
		})
		renderApp('/galeria/p1')
		expect(await screen.findByText('Oficial')).toBeInTheDocument()
		await userEvent.click(screen.getByRole('button', { name: 'Remezclar' }))
		expect(await screen.findByRole('button', { name: 'Editar', pressed: true })).toBeInTheDocument()
	})
})

describe('mis datos', () => {
	it('descarga y borrado de la cuenta con contraseña', async () => {
		let sent: unknown
		mockFetch({
			'GET /api/v1/auth/me': () => ({ body: user }),
			'DELETE /api/v1/auth/me': (init) => {
				sent = JSON.parse(String(init?.body))
				return sent && (sent as { password: string }).password === 'buena'
					? { status: 204 }
					: { status: 422, body: { error: 'wrong_password', message: 'La contraseña no es correcta' } }
			},
		})
		renderApp('/cuenta')
		expect(await screen.findByRole('link', { name: 'Descargar mis datos' })).toHaveAttribute(
			'href',
			'/api/v1/auth/me/export',
		)
		await userEvent.click(screen.getByRole('button', { name: 'Borrar mi cuenta…' }))
		await userEvent.type(screen.getByLabelText(/contraseña para confirmar/), 'mala')
		await userEvent.click(screen.getByRole('button', { name: 'Borrar mi cuenta' }))
		expect(await screen.findByText(/La contraseña no es correcta\./)).toBeInTheDocument()
		await userEvent.clear(screen.getByLabelText(/contraseña para confirmar/))
		await userEvent.type(screen.getByLabelText(/contraseña para confirmar/), 'buena')
		await userEvent.click(screen.getByRole('button', { name: 'Borrar mi cuenta' }))
		expect(sent).toEqual({ password: 'buena' })
		expect(await screen.findByRole('button', { name: /Entrar/ })).toBeInTheDocument()
	})
})
