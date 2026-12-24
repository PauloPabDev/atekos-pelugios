import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import type { OAuthGrant } from '@atekos/shared'
import { mockFetch, renderApp, user } from '../test/utils'

test('enseña la dirección del MCP y los enlaces de instalación', async () => {
	mockFetch({
		'GET /api/v1/auth/me': () => ({ body: user }),
		'GET /api/v1/oauth/grants': () => ({ body: [] }),
	})
	renderApp('/conectar')
	await userEvent.click(await screen.findByRole('button', { name: /Otro agente/ }))
	const url = `${location.origin}/api/v1/mcp`

	expect(await screen.findByText(url)).toBeInTheDocument()
	const cursor = new URL(screen.getByText('Instalar en Cursor').getAttribute('href')!)
	expect(JSON.parse(atob(cursor.searchParams.get('config')!))).toEqual({ url })
	const vscode = screen.getByText('Instalar en VS Code').getAttribute('href')!
	expect(JSON.parse(decodeURIComponent(vscode.split('?')[1]!))).toEqual({ name: 'atekos', type: 'http', url })
})

test('apps conectadas: lista los grants y Revocar llama a DELETE y recarga la lista', async () => {
	const grant: OAuthGrant = {
		id: crypto.randomUUID(),
		clientName: 'Claude',
		scopes: ['devices:read', 'displays:write'],
		createdAt: new Date().toISOString(),
		lastUsedAt: null,
	}
	let grants = [grant]
	const fetch = mockFetch({
		'GET /api/v1/auth/me': () => ({ body: user }),
		'GET /api/v1/devices': () => ({ body: [] }),
		'GET /api/v1/displays': () => ({ body: [] }),
		'GET /api/v1/tokens': () => ({ body: [] }),
		'GET /api/v1/oauth/grants': () => ({ body: grants }),
		[`DELETE /api/v1/oauth/grants/${grant.id}`]: () => {
			grants = []
			return { status: 204 }
		},
	})
	renderApp('/conectar')

	const list = await screen.findByRole('list', { name: 'Apps conectadas' })
	expect(await within(list).findByText('Claude')).toBeInTheDocument()
	expect(list).toHaveTextContent('devices:read, displays:write')
	expect(list).toHaveTextContent('nunca')

	await userEvent.click(within(list).getByRole('button', { name: 'Revocar Claude' }))
	await userEvent.click(within(list).getByRole('button', { name: 'Sí, revocar' }))

	expect(await screen.findByText('Ninguna app conectada.')).toBeInTheDocument()
	expect(fetch).toHaveBeenCalledWith(`/api/v1/oauth/grants/${grant.id}`, expect.objectContaining({ method: 'DELETE' }))
	expect(list).not.toHaveTextContent('Claude')
})
