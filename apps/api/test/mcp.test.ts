import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { decodeImage, rgb565, type DisplayTemplate } from '@atekos/shared'
import { METADISPLAY_CONTRACT } from '@atekos/shared/contract'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PNG } from 'pngjs'
import { SKILL_NAMES } from '../src/mcp/skills'
import { connect, registeredUser } from './oauth-helpers'
import { startStack } from './stack'

let s: Awaited<ReturnType<typeof startStack>>
beforeAll(async () => {
	s = await startStack()
})
afterAll(() => s?.stop())

const status = JSON.parse(
	readFileSync(new URL('../../../docs/metadisplay/examples/status-template.json', import.meta.url), 'utf8'),
)

// PNG de w×h en base64, con el color RGBA de cada píxel.
function png(w: number, h: number, color: (x: number, y: number) => number[]) {
	const p = new PNG({ width: w, height: h })
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p.data.set(color(x, y), (y * w + x) * 4)
	return PNG.sync.write(p).toString('base64')
}

async function mcp(token: string) {
	const client = new Client({ name: 'test', version: '1.0.0' })
	await client.connect(
		new StreamableHTTPClientTransport(new URL(`${s.url}/api/v1/mcp`), {
			requestInit: { headers: { authorization: `Bearer ${token}` } },
		}),
	)
	const call = async (name: string, args: Record<string, unknown> = {}) => {
		const r = (await client.callTool({ name, arguments: args })) as CallToolResult
		const text = r.content[0]?.type === 'text' ? r.content[0].text : ''
		let body: unknown = text
		try {
			body = JSON.parse(text)
		} catch {
			// errores de validación de entrada del SDK: texto plano
		}
		return { isError: r.isError === true, body: body as Record<string, unknown>, text }
	}
	return { client, call }
}

describe('mcp', () => {
	it('sin token → 401 con resource_metadata para descubrir OAuth; GET → 405', async () => {
		const res = await request(s.url).post('/api/v1/mcp').send({ jsonrpc: '2.0', id: 1, method: 'ping' }).expect(401)
		expect(res.headers['www-authenticate']).toContain(
			`resource_metadata="${s.url}/.well-known/oauth-protected-resource/api/v1/mcp"`,
		)
		// Un token de API normal tampoco vale aquí.
		await request(s.url).post('/api/v1/mcp').set('authorization', 'Bearer dmt_x').send({}).expect(401)
		const { agent } = await registeredUser(s.url)
		const t = await connect(s.url, agent)
		await request(s.url).get('/api/v1/mcp').set('authorization', `Bearer ${t.access_token}`).expect(405)
	})

	it('crea y actualiza dispositivos y pantallas con los mismos casos de uso que la REST', async () => {
		const { agent } = await registeredUser(s.url)
		const { client, call } = await mcp((await connect(s.url, agent)).access_token)

		const tools = (await client.listTools()).tools.map((t) => t.name).sort()
		expect(tools).toEqual([
			'automatizar',
			'compartir',
			'create_device',
			'create_display',
			'create_display_token',
			'delete_asset_v2',
			'delete_display_template',
			'edit_template',
			'enlazar',
			'get_device',
			'get_display',
			'get_display_asset',
			'get_display_contract',
			'get_display_guide',
			'get_display_state',
			'get_display_template',
			'get_skill',
			'get_template_docs',
			'instrucciones',
			'list_devices',
			'list_display_events',
			'list_displays',
			'list_skills',
			'manage_actions',
			'manage_webhooks',
			'mandar_datos',
			'mandar_evento',
			'mis_pantallas',
			'poner_escena',
			'press_button',
			'preview_display',
			'send_display_command',
			'send_event',
			'set_device_state',
			'set_display_constants',
			'set_display_template',
			'set_enabled',
			'set_template_docs',
			'set_template_v2',
			'set_vars',
			'update_device_data',
			'update_display',
			'update_display_data',
			'upload_asset_v2',
			'upload_display_image',
			'validate_template_v2',
		])

		// El contrato 2 es el de por defecto; el 1.x, con el origen de este despliegue, queda como histórico.
		expect((await call('get_display_contract')).text).toContain('# MetaDisplay Protocol 2')
		expect((await call('get_display_contract', { part: 'template-schema' })).body).toMatchObject({ type: 'object' })
		const contract = (await call('get_display_contract', { part: 'asyncapi' })).body as {
			info: { version: string }
			servers: object
		}
		expect(contract.info.version).toBe(METADISPLAY_CONTRACT.version)
		expect(contract.servers).toEqual({ atekos: expect.objectContaining({ host: new URL(s.url).host, protocol: 'ws' }) })
		expect((await call('get_display_contract', { part: 'openapi' })).body.openapi).toBe('3.1.0')
		const resources = (await client.listResources()).resources.map((r) => r.uri).sort()
		expect(resources).toEqual([
			'atekos://contract/asyncapi.json',
			'atekos://contract/openapi.json',
			'atekos://contract/v2/fonts/FORMAT.md',
			'atekos://contract/v2/mdp2.md',
			'atekos://contract/v2/messages.schema.json',
			'atekos://contract/v2/template.schema.json',
			'atekos://guide/mdp2.md',
			'atekos://guide/pantallas.md',
			...[...SKILL_NAMES].sort().map((n) => `atekos://skill/${n}.md`),
		])
		const res = await client.readResource({ uri: 'atekos://contract/asyncapi.json' })
		expect(JSON.parse((res.contents[0] as { text: string }).text).asyncapi).toBe('3.0.0')

		const created = await call('create_device', { slug: 'luz-salon', name: 'Luz del salón', type: 'light' })
		expect(created).toMatchObject({ isError: false, body: { slug: 'luz-salon', visibility: 'private', state: false } })
		const id = created.body.id
		expect((await call('set_device_state', { id, state: true })).body.state).toBe(true)
		expect((await call('update_device_data', { id, data: { brillo: 80 } })).body.data).toEqual({ brillo: 80 })
		const rest = await agent.get(`/api/v1/devices/${id}`).expect(200)
		expect(rest.body).toMatchObject({ state: true, data: { brillo: 80 } })
		expect((await call('list_devices')).body).toHaveLength(1)

		const dup = await call('create_device', { slug: 'luz-salon', name: 'Otra' })
		expect(dup).toMatchObject({ isError: true, body: { error: 'conflict' } })
		const missing = await call('get_device', { id: '00000000-0000-4000-8000-000000000000' })
		expect(missing).toMatchObject({ isError: true, body: { error: 'not_found' } })

		const display = await call('create_display', { deviceId: 'md-34b7da01abcd', name: 'Salón', protocol: 1 })
		expect(display).toMatchObject({ isError: false, body: { deviceId: 'md-34B7DA01ABCD', activeTemplateId: 'inicio' } })

		const outside = { ...status, elements: [{ type: 'rect', x: 170, y: 0, w: 10, h: 10 }] }
		const bad = await call('set_display_template', { deviceId: 'md-34B7DA01ABCD', template: outside })
		expect(bad.isError).toBe(true)
		expect(bad.text).toContain('se sale de 172×320')

		const tpl = await call('set_display_template', { deviceId: 'md-34B7DA01ABCD', template: status })
		expect(tpl.body).toMatchObject({ activeTemplateId: 'status.v1', template: { version: 2 } })
		const values = { serverStatus: 'OK', daysText: 'hace 2 min' }
		expect((await call('update_display_data', { deviceId: 'md-34B7DA01ABCD', values })).body).toEqual({ values })
		const detail = await call('get_display', { deviceId: 'md-34b7da01abcd' })
		expect(detail.body).toMatchObject({ values, templates: [{ id: 'inicio' }, { id: 'status.v1' }] })
		expect((await agent.get('/api/v1/displays/md-34B7DA01ABCD').expect(200)).body.values).toEqual(values)
	})

	it('los scopes del consentimiento limitan las herramientas; revocar corta el acceso', async () => {
		const { agent } = await registeredUser(s.url)
		const { client, call } = await mcp((await connect(s.url, agent, { scope: 'devices:read' })).access_token)
		expect((await call('list_devices')).body).toEqual([])
		expect(await call('create_device', { slug: 'x', name: 'X' })).toMatchObject({
			isError: true,
			body: { error: 'forbidden' },
		})
		expect(await call('create_display', { deviceId: 'md-000000000001', name: 'X' })).toMatchObject({
			isError: true,
			body: { error: 'forbidden' },
		})
		expect((await call('list_displays')).isError).toBe(true)

		const [grant] = (await agent.get('/api/v1/oauth/grants').expect(200)).body
		await agent.delete(`/api/v1/oauth/grants/${grant.id}`).expect(204)
		await expect(client.listTools()).rejects.toThrow()
	})

	it('pantallas: imágenes por referencia, guardar sin activar, datos, comandos, eventos, borrado y guía', async () => {
		const { agent } = await registeredUser(s.url)
		const { client, call } = await mcp((await connect(s.url, agent)).access_token)
		const deviceId = 'md-0000000000A1'
		await call('create_display', { deviceId, name: 'Taller', protocol: 1 })
		const rest = async () => (await agent.get(`/api/v1/displays/${deviceId}`).expect(200)).body

		// Subida en base64: un PNG de 400×200, rojo a la izquierda y azul a la derecha, encajado en 4×2 con fill.
		// Con ruido en los 2 bits bajos (que RGB565 descarta) para que pase de los 32 KB del resto de la API.
		const n = () => Math.floor(Math.random() * 4)
		const noisy = png(400, 200, (x) => (x < 200 ? [255 - n(), n(), n(), 255] : [n(), n(), 255 - n(), 255]))
		expect(noisy.length).toBeGreaterThan(32 * 1024)
		const up = await call('upload_display_image', { deviceId, base64: noisy, width: 4, height: 2, fit: 'fill' })
		expect(up).toMatchObject({ isError: false, body: { ref: expect.stringMatching(/^ref:[0-9a-f]{16}$/) } })
		const { ref, element } = up.body as { ref: string; element: Record<string, unknown> }
		expect(element).toMatchObject({ type: 'image', x: 0, y: 0, w: 4, h: 2, data: ref })

		const template = (version: number, data = ref) => ({
			id: 'foto',
			version,
			elements: [
				{ ...element, x: 10, y: 20, data },
				{ type: 'text', x: 10, y: 40, format: 'Temp: {temp} C' },
			],
			actions: [],
		})
		const saved = await call('set_display_template', { deviceId, template: template(1) })
		expect(saved).toMatchObject({ isError: false, body: { activeTemplateId: 'foto', variables: ['temp'] } })
		expect((saved.body.template as DisplayTemplate).elements[0]).toMatchObject({ data: ref })
		// En la BD están los píxeles reales, no la referencia.
		const stored = (await rest()).template.elements[0]
		const px = decodeImage(stored.encoding, stored.data, 4, 2)!
		const color = (c: number) => (c === rgb565(255, 0, 0) ? 'R' : c === rgb565(0, 0, 255) ? 'B' : '?')
		expect([...px].map(color).join('')).toBe('RRBBRRBB')

		// get → set conserva la imagen; una referencia desconocida da unknown_image_ref.
		const detail = await call('get_display', { deviceId })
		expect(detail.body).toMatchObject({
			info: null,
			lastSeenAt: null,
			template: { elements: [{ data: ref }, { type: 'text' }] },
		})
		const got = await call('get_display_template', { deviceId })
		expect(got.body).toMatchObject({ id: 'foto', elements: [{ data: ref }, { type: 'text' }] })
		await call('set_display_template', { deviceId, template: { ...got.body, version: 2 } })
		expect((await rest()).template).toMatchObject({ version: 2, elements: [{ data: stored.data }, { type: 'text' }] })
		const unknown = await call('set_display_template', { deviceId, template: template(3, 'ref:0000000000000000') })
		expect(unknown).toMatchObject({ isError: true, body: { error: 'unknown_image_ref' } })
		const wrong = await call('set_display_template', {
			deviceId,
			template: { ...template(3), elements: [{ ...element, w: 5 }] },
		})
		expect(wrong).toMatchObject({ isError: true, body: { error: 'invalid_template' } })

		// activate:false guarda sin cambiar la activa; update_display la activa y renombra.
		const other = { id: 'otra', version: 1, elements: [{ type: 'text', x: 0, y: 0, bind: 'msg' }], actions: [] }
		const kept = await call('set_display_template', { deviceId, template: other, activate: false })
		expect(kept.body).toMatchObject({
			activeTemplateId: 'foto',
			templates: [{ id: 'foto' }, { id: 'inicio' }, { id: 'otra' }],
		})
		expect((await call('get_display_template', { deviceId, templateId: 'otra' })).body).toMatchObject({ id: 'otra' })
		expect((await call('get_display_template', { deviceId, templateId: 'no' })).body).toMatchObject({
			error: 'not_found',
		})
		const patched = await call('update_display', { deviceId, name: 'Taller 2', activeTemplateId: 'otra' })
		expect(patched.body).toMatchObject({ name: 'Taller 2', activeTemplateId: 'otra' })

		// Borrar: la activa no (409); otra sí.
		expect(await call('delete_display_template', { deviceId, templateId: 'otra' })).toMatchObject({
			isError: true,
			body: { error: 'conflict' },
		})
		expect((await call('delete_display_template', { deviceId, templateId: 'inicio' })).body).toEqual({ ok: true })

		// Datos: merge por defecto; replace sustituye todos.
		await call('update_display_data', { deviceId, values: { temp: 20, msg: 'hola' } })
		expect((await call('update_display_data', { deviceId, values: { temp: 21 } })).body).toEqual({
			values: { temp: 21, msg: 'hola' },
		})
		expect((await call('update_display_data', { deviceId, values: { msg: 'solo' }, replace: true })).body).toEqual({
			values: { msg: 'solo' },
		})

		// Comandos: sin conexión → device_offline.
		const cmd = await call('send_display_command', { deviceId, command: { type: 'display.brightness', percent: 30 } })
		expect(cmd).toMatchObject({ isError: true, body: { error: 'device_offline' } })

		// Eventos: del más reciente al más antiguo, con limit.
		const { id: displayId, ownerId } = (await s.c.displays.repo.findByHardwareId(deviceId))!
		for (const eventId of ['e1', 'e2'])
			await s.c.displays.eventLog.appendTouch({
				displayId,
				ownerId,
				eventId,
				actionId: 'ir',
				name: null,
				x: 0,
				y: 0,
				templateId: 'otra',
				templateVersion: 1,
				status: 'ok',
				toast: 'Accion recibida',
				source: 'button',
				button: 0,
				press: 'short',
			})
		const events = await call('list_display_events', { deviceId, limit: 1 })
		expect(events.body).toEqual([expect.objectContaining({ eventId: 'e2', source: 'button' })])

		// Subidas inválidas.
		const both = await call('upload_display_image', {
			deviceId,
			base64: noisy,
			url: 'https://x.example/a.png',
			width: 4,
			height: 2,
		})
		expect(both.body).toMatchObject({ error: 'invalid_input' })
		const huge = await call('upload_display_image', { deviceId, base64: noisy, width: 320, height: 320 })
		expect(huge.body).toMatchObject({ error: 'invalid_size' })
		const notImage = await call('upload_display_image', { deviceId, base64: 'aG9sYQ==', width: 4, height: 2 })
		expect(notImage.body).toMatchObject({ error: 'unsupported_image' })
		const local = await call('upload_display_image', { deviceId, url: 'https://127.0.0.1/a.png', width: 4, height: 2 })
		expect(local.body).toMatchObject({ error: 'forbidden_url' })

		// La guía, como herramienta y como recurso.
		const guide = await call('get_display_guide', { protocol: 1 })
		expect(guide.text).toContain('# Pantallas MetaDisplay')
		const res = await client.readResource({ uri: 'atekos://guide/pantallas.md' })
		expect((res.contents[0] as { text: string }).text).toBe(guide.text)
	})

	it('MDP2: crear → validar mal → corregir → aplicar → subir imagen → set_vars → preview_display', async () => {
		const { agent } = await registeredUser(s.url)
		const { client, call } = await mcp((await connect(s.url, agent)).access_token)
		const deviceId = 'md-0000000000B2'
		expect((await call('create_display', { deviceId, name: 'Nueva' })).body).toMatchObject({ protocol: 2 })

		const template = (w: string, items: object[] = []) => ({
			id: 'barra',
			screen: { bg: '#000000' },
			vars: { n: 0 },
			layers: [{ id: 'a', items: [{ type: 'rect', x: 0, y: 0, w, h: 10, fill: '#FF0000' }, ...items] }],
		})
		const issueShape = {
			path: '/layers/0/items/0/w',
			code: 'expr_syntax',
			message: expect.any(String),
			hint: expect.any(String),
		}
		const bad = await call('validate_template_v2', { deviceId, template: template('=(n') })
		expect(bad.body).toMatchObject({ ok: false, issues: [issueShape] })
		expect(await call('set_template_v2', { deviceId, template: template('=(n') })).toMatchObject({
			isError: true,
			body: { error: 'invalid_template', issues: [issueShape] },
		})
		expect((await call('validate_template_v2', { deviceId, template: template('=n') })).body).toMatchObject({
			ok: true,
		})
		expect((await call('set_template_v2', { deviceId, template: template('=n') })).body).toMatchObject({
			activeTemplateId: 'barra',
			rev: expect.any(String),
		})

		const green = png(4, 4, () => [0, 255, 0, 255])
		expect((await call('upload_asset_v2', { deviceId, assetId: 'logo', base64: green })).body).toMatchObject({
			id: 'logo',
			w: 4,
			h: 4,
		})
		const forbidden = await call('upload_asset_v2', { deviceId, assetId: 'x', url: 'https://127.0.0.1/a.png' })
		expect(forbidden).toMatchObject({ isError: true, body: { error: 'forbidden_url', issues: [{ path: '/url' }] } })

		expect((await call('set_vars', { deviceId, vars: { n: 50 } })).body).toEqual({ vars: { n: 50 } })
		expect(await call('set_vars', { deviceId, vars: { n: [1] } })).toMatchObject({
			isError: true,
			body: { error: 'invalid_vars', issues: [{ path: '/n', code: 'bad_value' }] },
		})

		// Devuelve la imagen: la barra mide `n` y el borrador puede usar el asset subido (escala 2 por defecto).
		const image = { type: 'image', asset: 'logo', x: 20, y: 20 }
		const shot = (await client.callTool({
			name: 'preview_display',
			arguments: { deviceId, template: template('=n', [image]) },
		})) as CallToolResult
		expect(shot.isError).toBeFalsy()
		const content = shot.content[0] as { type: string; data: string; mimeType: string }
		expect(content).toMatchObject({ type: 'image', mimeType: 'image/png' })
		const pic = PNG.sync.read(Buffer.from(content.data, 'base64'))
		const at = (img: PNG, x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4).subarray(0, 3)]
		expect([pic.width, pic.height]).toEqual([344, 640])
		expect([at(pic, 99, 0), at(pic, 100, 0), at(pic, 42, 42)]).toEqual([
			[255, 0, 0],
			[0, 0, 0],
			[0, 255, 0],
		])

		// REST: la activa, con vars encima sin guardarlas; y errores con path.
		const url = `/api/v1/displays/${deviceId}/preview`
		const rest = await agent
			.post(url)
			.send({ vars: { n: 10 } })
			.expect('content-type', 'image/png')
			.expect(200)
		const small = PNG.sync.read(rest.body as Buffer)
		expect([small.width, at(small, 9, 0), at(small, 10, 0)]).toEqual([172, [255, 0, 0], [0, 0, 0]])
		expect((await agent.get(`/api/v1/displays/${deviceId}`).expect(200)).body.vars).toEqual({ n: 50 })
		const invalid = await agent.post(url).send({ scale: 9 }).expect(422)
		expect(invalid.body.issues).toMatchObject([{ path: '/scale', code: 'bad_value' }])

		expect((await call('send_event', { deviceId, name: 'aviso' })).body).toMatchObject({ error: 'device_offline' })
		expect((await call('manage_webhooks', { deviceId })).text).toBe('[]')
		const hooks = [{ event: 'b', url: 'https://127.0.0.1/x' }]
		expect((await call('manage_webhooks', { deviceId, hooks })).body).toMatchObject({ error: 'invalid_hooks' })
		expect((await call('get_display', { deviceId })).body).toMatchObject({ protocol: 2, vars: { n: 50 } })
		expect((await call('list_display_events', { deviceId })).text).toBe('[]')
		expect((await call('list_display_events', { deviceId, kind: 'all' })).text).toBe('[]')
		// 2.4: acciones con token (el secreto no vuelve), botones y documentación
		expect((await call('manage_actions', { deviceId })).text).toBe('[]')
		const action = {
			on: 'venta',
			name: 'Venta',
			url: 'https://93.184.215.14/v',
			auth: { type: 'bearer', secret: 'TOKEN-1' },
		}
		const saved = await call('manage_actions', { deviceId, actions: [action] })
		expect(saved.text).not.toContain('TOKEN-1')
		expect(saved.body).toMatchObject([{ on: 'venta', auth: { type: 'bearer', hasSecret: true } }])
		expect(
			(await call('manage_actions', { deviceId, actions: [{ ...action, url: 'https://127.0.0.1/x' }] })).body,
		).toMatchObject({
			error: 'invalid_actions',
		})
		expect((await call('press_button', { deviceId, press: 'short' })).body).toMatchObject({ error: 'offline' })
		expect(
			(await call('send_display_command', { deviceId, command: { op: 'reset', mode: 'soft' } })).body,
		).toMatchObject({
			error: 'offline',
		})
		expect((await call('get_template_docs', { deviceId })).body).toMatchObject({ vars: expect.any(Array) })
		expect((await call('set_template_docs', { deviceId, instructions: '# Uso' })).body).toMatchObject({
			instructions: '# Uso',
		})
		expect((await call('get_display', { deviceId })).body).toMatchObject({ docs: { hasInstructions: true } })
		// Las herramientas de siempre también valen en una 2: plantilla horizontal, datos e imágenes.
		const wide = {
			id: 'ancha',
			screen: { rot: 90 },
			layers: [{ id: 'a', items: [{ type: 'rect', x: 0, y: 0, w: 320, h: 10, fill: '#FF0000' }] }],
		}
		expect((await call('set_display_template', { deviceId, template: wide })).body).toMatchObject({
			activeTemplateId: 'ancha',
		})
		// Lo que anuncia el esquema (objeto libre) y lo que manda un cliente con la lista antigua.
		const advertised = (await client.listTools()).tools.find((t) => t.name === 'set_display_template')!
		expect(advertised.inputSchema.properties!.template).toMatchObject({ type: 'object' })
		expect(advertised.inputSchema.properties!.template).not.toHaveProperty('required')
		const stale = { ...wide, version: 1, elements: [], actions: [] }
		expect((await call('set_display_template', { deviceId, template: stale })).body).toMatchObject({
			activeTemplateId: 'ancha',
		})
		expect((await call('set_display_template', { deviceId, template: wide, activate: false })).body).toMatchObject({
			error: 'not_supported',
		})
		expect((await call('get_display_template', { deviceId })).body).toMatchObject({ id: 'ancha', screen: { rot: 90 } })
		expect((await call('update_display_data', { deviceId, values: { n: 1 } })).body).toEqual({ vars: { n: 1 } })
		// Ruido: un PNG de más de 1 MB, que antes no cabía en el cuerpo del MCP.
		const big = png(700, 700, () => [Math.random() * 256, Math.random() * 256, Math.random() * 256, 255])
		expect(big.length).toBeGreaterThan(1_048_576)
		const photo = await call('upload_display_image', { deviceId, assetId: 'foto', base64: big, width: 40, height: 40 })
		expect(photo.body).toMatchObject({ id: 'foto', w: 40, h: 40 })
		expect((await call('upload_display_image', { deviceId, base64: green })).body).toMatchObject({
			error: 'invalid_input',
		})
		expect((await call('delete_asset_v2', { deviceId, assetId: 'foto' })).body).toEqual({ ok: true })

		// Otro usuario no la ve.
		const other = await mcp((await connect(s.url, (await registeredUser(s.url)).agent)).access_token)
		for (const tool of ['preview_display', 'manage_webhooks', 'get_display'])
			expect((await other.call(tool, { deviceId })).body, tool).toMatchObject({ error: 'not_found' })
		expect((await other.call('set_vars', { deviceId, vars: { n: 1 } })).body).toMatchObject({ error: 'not_found' })
	})

	it('2.1: token de pantalla, constantes, ver un asset, editar por partes, estado y skills', async () => {
		const { agent } = await registeredUser(s.url)
		// Sin marcar «crear tokens», una app con displays:write no puede crearlos.
		const plain = await mcp((await connect(s.url, agent)).access_token)
		await plain.call('create_display', { deviceId: 'md-0000000000C9', name: 'Sin permiso' })
		const denied = await plain.call('create_display_token', { deviceId: 'md-0000000000C9' })
		expect(denied).toMatchObject({ isError: true, body: { error: 'forbidden' } })
		expect(denied.text).toContain('marcar ese permiso')

		const grant = await connect(s.url, agent, { grant: ['devices:read', 'displays:write', 'displays:tokens'] })
		const { client, call } = await mcp(grant.access_token)
		const deviceId = 'md-0000000000E1'
		await call('create_display', { deviceId, name: 'Barra' })
		const path = `/api/v1/displays/${deviceId}`
		const displayId = (await agent.get(path).expect(200)).body.id as string

		// ninguna herramienta borra pantallas ni dispositivos
		const names = (await client.listTools()).tools.map((t) => t.name)
		expect(names.filter((n) => /^(delete|remove)_(display|device)$/.test(n))).toEqual([])

		// ---------- token: solo display:connect, de esa pantalla, visible una vez y auditado ----------
		// pedir otro alcance no sirve de nada: la herramienta no lo admite
		const made = await call('create_display_token', { deviceId, scopes: ['displays:write'] })
		expect(made.body).toMatchObject({ deviceId, scopes: ['display:connect'], expiresAt: null })
		const secret = made.body.token as string
		expect(secret).toMatch(/^dmt_/)
		const tokens = (await agent.get('/api/v1/tokens').expect(200)).body as Record<string, unknown>[]
		expect(tokens).toEqual([expect.objectContaining({ displayId, deviceId: null, scopes: ['display:connect'] })])
		expect(JSON.stringify(tokens)).not.toContain(secret)
		await request(s.url).get(path).set('authorization', `Bearer ${secret}`).expect(404) // no administra
		const audit = await s.c.mongo.collection('display_events').find({ 'command.type': 'token.create' }).toArray()
		expect(audit).toMatchObject([{ actor: { kind: 'token' }, command: { tokenId: made.body.tokenId } }])
		expect(JSON.stringify(audit)).not.toContain(secret)
		for (let i = 1; i < 10; i++) expect((await call('create_display_token', { deviceId })).isError).toBe(false)
		expect((await call('create_display_token', { deviceId })).body).toMatchObject({ error: 'too_many_requests' })

		const reader = await mcp(
			(await connect(s.url, (await registeredUser(s.url)).agent, { scope: 'devices:read' })).access_token,
		)
		expect((await reader.call('create_display_token', { deviceId })).isError).toBe(true)
		// Con todos los permisos, otra cuenta sigue sin ver la pantalla.
		const all = ['devices:read', 'displays:write', 'displays:tokens']
		const other = await mcp((await connect(s.url, (await registeredUser(s.url)).agent, { grant: all })).access_token)
		for (const [tool, args] of [
			['create_display_token', {}],
			['get_display_state', {}],
			['set_display_constants', { constants: {} }],
			['get_display_asset', { assetId: 'logo' }],
			['edit_template', { ops: [{ op: 'remove', path: '/layers/0' }] }],
		] as const)
			expect((await other.call(tool, { deviceId, ...args })).body, tool).toMatchObject({ error: 'not_found' })

		// ---------- constantes y estado ----------
		expect((await call('set_display_constants', { deviceId, constants: { mesa: 4 } })).body).toEqual({
			constants: { mesa: 4 },
		})
		expect((await call('get_display', { deviceId })).body).toMatchObject({ constants: { mesa: 4 } })
		expect((await call('get_display_state', { deviceId })).body).toEqual({
			online: false,
			state: null,
			at: null,
			fresh: false,
		})
		const rotate = { op: 'rotate', rot: 90 }
		expect((await call('send_display_command', { deviceId, command: rotate })).body).toMatchObject({
			error: 'device_offline',
		})

		// ---------- ver un asset ----------
		await call('upload_asset_v2', { deviceId, assetId: 'logo', base64: png(8, 8, () => [0, 255, 0, 255]) })
		const shot = (await client.callTool({
			name: 'get_display_asset',
			arguments: { deviceId, assetId: 'logo' },
		})) as CallToolResult
		const image = shot.content[0] as { type: string; data: string; mimeType: string }
		expect(image).toMatchObject({ type: 'image', mimeType: 'image/png' })
		expect(PNG.sync.read(Buffer.from(image.data, 'base64')).width).toBe(64) // ampliada para poder mirarla

		// ---------- editar por partes ----------
		const edit = (ops: object[], templateId?: string) =>
			call('edit_template', { deviceId, ops, ...(templateId && { templateId }) })
		const sprite = { type: 'sprite', id: 'bicho', x: 0, y: 0, rows: ['##', '#.'], pal: { '#': '#FF0000' } }
		const edited = await edit([
			{ op: 'add', path: '/layers/-', value: { id: 'fx', items: [sprite] } },
			{ op: 'add', path: '/vars/vel', value: 3 },
			{ op: 'add', path: '/lists/xs', value: [1, 2] },
			{ op: 'add', path: '/functions/sube', value: [{ inc: 'vel' }] },
			{ op: 'add', path: '/rules/-', value: { on: 'btn0.short', do: [{ call: 'sube' }] } },
			{ op: 'move', from: '/layers/fx', path: '/layers/base' },
			{ op: 'replace', path: '/layers/fx/items/bicho/rows/1', value: '.#' },
			{ op: 'add', path: '/layers/fx/items/bicho', value: { type: 'rect', x: 0, y: 0, w: 1, h: 1, fill: '#000' } },
		])
		expect(edited.body).toMatchObject({
			templateId: 'inicio',
			version: 2,
			active: true,
			layers: [
				{ id: 'fx', items: 2 },
				{ id: 'base', items: 2 },
			],
		})
		const stored = (await call('get_display_template', { deviceId })).body
		expect(stored).toMatchObject({
			vars: { mensaje: '', vel: 3 },
			layers: [{ items: [{ type: 'rect' }, { rows: ['##', '.#'] }] }, { id: 'base' }],
		})

		// todo o nada: una operación mala o un resultado inválido no guardan nada
		const remove = { op: 'remove', path: '/layers/fx' }
		expect((await edit([remove, { op: 'remove', path: '/layers/nada' }])).body).toMatchObject({
			error: 'invalid_edit',
			issues: [{ path: '/ops/1' }],
		})
		for (const path of ['/__proto__/x', '/layers/base/__proto__', '/vars/__proto__'])
			expect((await edit([{ op: 'add', path, value: 1 }])).body, path).toMatchObject({ error: 'invalid_edit' })
		expect(
			(await edit([remove, { op: 'add', path: '/layers/base/items/-', value: { type: 'x' } }])).body,
		).toMatchObject({ error: 'invalid_template' })
		expect((await edit([{ op: 'replace', path: '/id', value: 'otra' }])).body).toMatchObject({ error: 'invalid_edit' })
		expect((await call('get_display_template', { deviceId })).body).toEqual(stored)

		// una guardada que no es la activa se edita sin activarla
		await call('set_template_v2', { deviceId, template: { id: 'noche', layers: [] } })
		const old = await edit([{ op: 'add', path: '/vars/vel', value: 9 }], 'inicio')
		expect(old.body).toMatchObject({ templateId: 'inicio', version: 3, active: false })
		expect((await call('get_display', { deviceId })).body).toMatchObject({ activeTemplateId: 'noche' })

		// ---------- skills ----------
		expect(((await call('list_skills')).body as unknown as { name: string }[]).map((k) => k.name)).toEqual(SKILL_NAMES)
		expect((await call('get_skill', { name: 'juegos' })).text).toContain('# Construir un videojuego')
		expect((await client.listPrompts()).prompts.map((p) => p.name)).toEqual(SKILL_NAMES)
		const prompt = await client.getPrompt({ name: 'logica' })
		expect(prompt.messages[0]!.content).toMatchObject({ text: expect.stringContaining('# Lógica') })
		const res = await client.readResource({ uri: 'atekos://skill/logica.md' })
		expect((res.contents[0] as { text: string }).text).toContain('# Lógica')
	})
})
