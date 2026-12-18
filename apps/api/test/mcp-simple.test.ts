// Las ocho herramientas de cada día (src/mcp/simple.ts): pantallas propias y compartidas por la misma puerta.
import { randomBytes } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, registeredUser } from './oauth-helpers'
import { startStack } from './stack'

let s: Awaited<ReturnType<typeof startStack>>
beforeAll(async () => {
	s = await startStack()
})
afterAll(() => s?.stop())

type Body = Record<string, unknown>

async function person() {
	const { agent } = await registeredUser(s.url)
	const me = (await agent.get('/api/v1/auth/me').expect(200)).body as { username: string }
	const client = new Client({ name: 'test', version: '1.0.0' })
	await client.connect(
		new StreamableHTTPClientTransport(new URL(`${s.url}/api/v1/mcp`), {
			requestInit: { headers: { authorization: `Bearer ${(await connect(s.url, agent)).access_token}` } },
		}),
	)
	const call = async (name: string, args: Body = {}) => {
		const r = (await client.callTool({ name, arguments: args })) as CallToolResult
		const text = r.content[0]?.type === 'text' ? r.content[0].text : ''
		let body: unknown = text
		try {
			body = JSON.parse(text)
		} catch {
			// la guía es Markdown
		}
		return { isError: r.isError === true, body: body as Body, text }
	}
	const display = async (name: string) =>
		(await call('create_display', { deviceId: `md-${randomBytes(6).toString('hex')}`, name })).body as {
			id: string
			deviceId: string
		}
	return { username: me.username, call, display }
}

describe('mcp: las ocho herramientas', () => {
	it('propias y compartidas: ver, datos, eventos, permisos y escenas', async () => {
		const ana = await person()
		const eva = await person()
		const salon = await ana.display('Salón')

		expect((await ana.call('instrucciones')).text).toContain('# Atekos, en corto')
		expect((await ana.call('mis_pantallas')).body).toMatchObject({
			propias: [{ id: salon.id, deviceId: salon.deviceId, nombre: 'Salón', escena: 'inicio' }],
			compartidas: [],
			invitaciones: [],
		})

		// la de otro no existe hasta que la comparten
		expect((await eva.call('mis_pantallas', { pantalla: salon.id })).body).toMatchObject({ error: 'not_found' })
		expect(
			await ana.call('compartir', {
				pantalla: salon.deviceId,
				accion: 'invitar',
				usuario: eva.username,
				permisos: ['mensajes', 'datos'],
			}),
		).toMatchObject({ isError: false })
		expect((await eva.call('mis_pantallas')).body).toMatchObject({
			invitaciones: [{ id: salon.id, nombre: 'Salón', permisos: ['mensajes', 'datos'] }],
		})
		expect(await eva.call('compartir', { pantalla: salon.id, accion: 'aceptar' })).toMatchObject({ isError: false })

		const view = (await eva.call('mis_pantallas', { pantalla: salon.id })).body
		expect(view).toMatchObject({ id: salon.id, tuya: false, escena: 'inicio', permisos: ['mensajes', 'datos'] })
		expect(view.deviceId).toBeUndefined() // el md-… de la ajena no se muestra

		expect(await eva.call('mandar_datos', { pantalla: salon.id, datos: { mensaje: 'Hola' } })).toMatchObject({
			isError: false,
		})
		expect((await ana.call('mis_pantallas', { pantalla: salon.deviceId })).body).toMatchObject({
			vars: { mensaje: 'Hola' },
		})
		// un invitado combina, nunca reemplaza; y sin «plantillas» no cambia la escena
		expect(
			(await eva.call('mandar_datos', { pantalla: salon.id, datos: { mensaje: 'x' }, reemplazar: true })).body,
		).toMatchObject({ error: 'forbidden' })
		expect((await eva.call('poner_escena', { pantalla: salon.id, enlace: 'latido' })).body).toMatchObject({
			error: 'forbidden',
		})
		// el permiso pasa; la placa no está conectada
		expect((await eva.call('mandar_evento', { pantalla: salon.id, nombre: 'aviso' })).body).toMatchObject({
			error: 'device_offline',
		})
		// compartir lo administra el dueño
		expect((await eva.call('compartir', { pantalla: salon.id, accion: 'ver' })).body).toMatchObject({
			error: 'forbidden',
		})

		expect(
			await ana.call('compartir', {
				pantalla: salon.id,
				accion: 'permisos',
				usuario: eva.username,
				permisos: ['mensajes'],
			}),
		).toMatchObject({ isError: false })
		expect((await eva.call('mandar_datos', { pantalla: salon.id, datos: { mensaje: 'y' } })).body).toMatchObject({
			error: 'forbidden',
		})
		await ana.call('compartir', { pantalla: salon.id, accion: 'pausar' })
		expect((await eva.call('mis_pantallas', { pantalla: salon.id })).body).toMatchObject({ error: 'not_found' })
		await ana.call('compartir', { pantalla: salon.id, accion: 'reanudar' })
		await ana.call('compartir', { pantalla: salon.id, accion: 'quitar', usuario: eva.username })
		expect((await eva.call('mis_pantallas')).body).toMatchObject({ compartidas: [], invitaciones: [] })

		// el dueño pone la escena de un enlace y vuelve a la de antes
		expect((await ana.call('poner_escena', { pantalla: salon.id, enlace: 'latido' })).body).toMatchObject({
			templateId: 'enlace-latido',
		})
		expect(
			(await ana.call('poner_escena', { pantalla: salon.id, escena: 'inicio', enlace: 'latido' })).body,
		).toMatchObject({ error: 'bad_request' })
		expect(await ana.call('poner_escena', { pantalla: salon.id, escena: 'inicio' })).toMatchObject({ isError: false })
		expect((await ana.call('mis_pantallas', { pantalla: salon.id })).body).toMatchObject({
			escena: 'inicio',
			escenas: expect.arrayContaining(['inicio', 'enlace-latido']),
		})
	})

	it('enlazar pone la escena en las propias; automatizar no lleva token', async () => {
		const ana = await person()
		const a = await ana.display('Cocina')
		const b = await ana.display('Taller')

		const link = (
			await ana.call('enlazar', { accion: 'crear', nombre: 'Casa', tipo: 'mensaje', pantallas: [a.deviceId, b.id] })
		).body
		expect(link).toMatchObject({
			name: 'Casa',
			kind: 'mensaje',
			escenas: [
				{ pantalla: 'Cocina', escena: 'enlace-mensaje' },
				{ pantalla: 'Taller', escena: 'enlace-mensaje' },
			],
		})
		expect((await ana.call('enlazar', { accion: 'ver' })).body).toMatchObject([{ id: link.id, name: 'Casa' }])
		expect(
			(await ana.call('enlazar', { accion: 'cambiar', enlace: link.id as string, pausado: true })).body,
		).toMatchObject({ paused: true })
		expect(await ana.call('enlazar', { accion: 'borrar', enlace: link.id as string })).toMatchObject({
			isError: false,
		})

		const kit = (await ana.call('automatizar', { pantalla: a.id })).body
		expect(kit.varsUrl).toBe(`${s.url}/api/v1/displays/${a.deviceId}/vars`)
		expect(kit.curl).toContain('Authorization: Bearer $ATEKOS_TOKEN')
		expect(kit.aiPrompt).toContain('ATEKOS_TOKEN')
		expect(kit.aiPrompt).not.toMatch(/Bearer \S{20,}/)
		expect(JSON.stringify(kit.n8nFlow)).not.toContain('Bearer')
		expect(kit).toMatchObject({ curlEvent: expect.stringContaining('"name":"mensaje"') })
	})
})
