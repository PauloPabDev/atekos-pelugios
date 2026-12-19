// «Mis datos» (descargar y borrar la cuenta) y el límite propio del registro
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { TemplateV2 } from '@atekos/shared/v2'
import { startStack } from './stack'

let s: Awaited<ReturnType<typeof startStack>>
beforeAll(async () => {
	s = await startStack()
})
afterAll(() => s?.stop())

const api = (path: string) => `/api/v1${path}`
const password = 'clave-larga-123'
let n = 0
async function registered(admin = false) {
	n++
	const email = `m${n}@x.com`
	const agent = request.agent(s.url)
	const res = await agent
		.post(api('/auth/register'))
		.send({ email, username: `persona${n}`, password })
		.expect(201)
	if (admin) s.c.env.ADMIN_USER_IDS.add(res.body.id)
	return { agent, id: res.body.id as string, email }
}

const template = (id: string, text = 'hola'): TemplateV2 => ({
	id,
	screen: { rot: 90, bg: '#000000' },
	layers: [{ id: 'base', items: [{ type: 'text', x: 4, y: 4, size: 16, text }] }],
})

describe('mis datos', () => {
	it('descarga todo lo suyo, sin contraseña ni secretos', async () => {
		const ana = await registered(true)
		await ana.agent.post(api('/displays')).send({ deviceId: 'md-0000000000a1', name: 'Mesa' }).expect(201)
		await ana.agent
			.post(api('/devices'))
			.send({ slug: 'luz', name: 'Luz', type: 'light', visibility: 'private' })
			.expect(201)
		const item = await ana.agent
			.post(api('/library'))
			.send({ template: template('reloj') })
			.expect(201)
		const pub = await ana.agent.post(api('/community')).send({ libraryId: item.body.id, title: 'Reloj' }).expect(201)
		await ana.agent.put(api(`/community/${pub.body.id}/like`)).expect(204)
		await ana.agent
			.post(api(`/community/${pub.body.id}/comments`))
			.send({ body: 'Mi nota' })
			.expect(201)

		const res = await ana.agent.get(api('/auth/me/export')).expect(200)
		expect(res.headers['content-disposition']).toMatch(
			/attachment; filename="?atekos-mis-datos-\d{4}-\d{2}-\d{2}\.json/,
		)
		expect(res.body.account).toMatchObject({ id: ana.id, email: ana.email })
		expect(res.body.displays.map((d: { hardwareId: string }) => d.hardwareId)).toEqual(['md-0000000000A1'])
		expect(res.body.devices.map((d: { slug: string }) => d.slug)).toEqual(['luz'])
		expect(res.body.library).toHaveLength(1)
		expect(res.body.publications.map((p: { id: string }) => p.id)).toEqual([pub.body.id])
		expect(res.body.likes).toEqual([pub.body.id])
		expect(res.body.comments[0].body).toBe('Mi nota')
		const text = JSON.stringify(res.body)
		expect(text).not.toMatch(/argon|password|hash/i)

		await request(s.url).get(api('/auth/me/export')).expect(401)
	})

	it('borrar la cuenta pide la contraseña, cierra todas sus sesiones y deja las copias de otros', async () => {
		const ana = await registered(true) // admin: su publicación sale directa
		const eva = await registered()
		await ana.agent.post(api('/displays')).send({ deviceId: 'md-0000000000b2', name: 'Sala' }).expect(201)
		const item = await ana.agent
			.post(api('/library'))
			.send({ template: template('pomodoro') })
			.expect(201)
		const pub = await ana.agent.post(api('/community')).send({ libraryId: item.body.id, title: 'Pomodoro' }).expect(201)
		const copy = await eva.agent.post(api(`/community/${pub.body.id}/install`)).expect(200)

		// otra sesión suya, en otro navegador
		const other = request.agent(s.url)
		await other.post(api('/auth/login')).send({ email: ana.email, password }).expect(200)

		await ana.agent.delete(api('/auth/me')).send({ password: 'otra-clave-mala' }).expect(422)
		await ana.agent.get(api('/auth/me')).expect(200)

		const gone = await ana.agent.delete(api('/auth/me')).send({ password }).expect(204)
		expect(String(gone.headers['set-cookie'])).toMatch(/sid=;/)
		await ana.agent.get(api('/auth/me')).expect(401)
		await other.get(api('/auth/me')).expect(401)
		await request(s.url).post(api('/auth/login')).send({ email: ana.email, password }).expect(401)

		// su publicación y su pantalla ya no existen; la copia de Eva sigue
		await request(s.url)
			.get(api(`/community/${pub.body.id}`))
			.expect(404)
		await eva.agent.get(api(`/library/${copy.body.id}`)).expect(200)
		await eva.agent.post(api('/displays')).send({ deviceId: 'md-0000000000b2', name: 'Ahora mía' }).expect(201)
		// el nombre de usuario queda libre
		await request(s.url)
			.post(api('/auth/register'))
			.send({ email: ana.email, username: `persona${n - 1}`, password })
			.expect(201)
	})
})

describe('registro', () => {
	it('tiene su propio límite por IP y hora', async () => {
		s.c.env.REGISTER_PER_HOUR = 2
		try {
			await registered()
			await registered()
			await request(s.url)
				.post(api('/auth/register'))
				.send({ email: 'tope@x.com', username: 'tope', password })
				.expect(429)
		} finally {
			s.c.env.REGISTER_PER_HOUR = 0
		}
	})
})
