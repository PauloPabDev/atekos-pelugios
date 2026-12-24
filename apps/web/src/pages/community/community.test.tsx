import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { mockFetch, renderApp, user } from '../../test/utils'

const me = { 'GET /api/v1/auth/me': () => ({ body: user }) }
const template = { id: 'reloj', layers: [{ id: 'base', items: [] }] }

describe('plantillas sin pantalla', () => {
	it('la biblioteca deja probar y guardar aunque no haya ninguna', async () => {
		const item = { id: 'a1', title: 'Mi reloj', template, assets: {}, publicationId: null, updatedAt: '2026-12-14' }
		mockFetch({
			...me,
			'GET /api/v1/library/a1': () => ({ body: item }),
			'GET /api/v1/displays': () => ({ body: [] }),
		})
		renderApp('/plantillas/a1')
		expect(await screen.findByText(/Aún no tienes pantalla/)).toBeInTheDocument()
		expect(screen.queryByRole('link', { name: 'Plaza' })).not.toBeInTheDocument()
	})

	it('se edita con el editor de siempre y se guarda en la biblioteca', async () => {
		const item = { id: 'a1', title: 'Mi reloj', template, assets: {}, publicationId: null, updatedAt: '2026-12-14' }
		let saved: unknown
		mockFetch({
			...me,
			'GET /api/v1/library/a1': () => ({ body: item }),
			'GET /api/v1/displays': () => ({ body: [] }),
			'PATCH /api/v1/library/a1': (init) => {
				saved = JSON.parse(String(init?.body))
				return { body: item }
			},
		})
		renderApp('/plantillas/a1')
		await userEvent.click(await screen.findByRole('button', { name: 'Editar' }))
		expect(screen.queryByRole('button', { name: /enviar a la pantalla/ })).not.toBeInTheDocument()
		await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
		expect(await screen.findByText('Guardada.')).toBeInTheDocument()
		expect(saved).toEqual({ template })
	})

	it('la galería se ve sin cuenta; la Plaza no sale a quien no es admin', async () => {
		mockFetch({
			'GET /api/v1/auth/me': () => ({ status: 401, body: { error: 'unauthorized' } }),
			'GET /api/v1/community?sort=recientes&offset=0': () => ({ body: [] }),
		})
		renderApp('/galeria')
		expect(await screen.findByText('No hay plantillas con esa búsqueda')).toBeInTheDocument()
		expect(screen.getByRole('link', { name: 'Entrar' })).toBeInTheDocument()
		expect(screen.queryByRole('link', { name: 'Plaza' })).not.toBeInTheDocument()
	})
})
