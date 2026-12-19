import { PNG } from 'pngjs'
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
let n = 0
async function registered(admin = false) {
	n++
	const agent = request.agent(s.url)
	const res = await agent
		.post(api('/auth/register'))
		.send({ email: `c${n}@x.com`, username: `creador${n}`, password: 'clave-larga-123' })
		.expect(201)
	if (admin) s.c.env.ADMIN_USER_IDS.add(res.body.id)
	return { agent, id: res.body.id as string }
}
type Agent = Awaited<ReturnType<typeof registered>>['agent']

const template = (id: string, text = 'hola', asset?: string): TemplateV2 => ({
	id,
	screen: { rot: 90, bg: '#000000' },
	layers: [
		{
			id: 'base',
			items: [
				{ type: 'text', x: 4, y: 4, size: 16, text },
				...(asset ? [{ type: 'image' as const, x: 0, y: 40, asset }] : []),
			],
		},
	],
})

const png = (shade: number) => {
	const img = new PNG({ width: 4, height: 4 })
	for (let i = 0; i < img.data.length; i += 4) img.data.set([shade, shade, shade, 255], i)
	return PNG.sync.write(img)
}
let macs = 0
async function screen(agent: Agent) {
	const deviceId = `md-0000000000${String(++macs).padStart(2, '0')}`
	await agent.post(api('/displays')).send({ deviceId, name: 'Mesa' }).expect(201)
	return deviceId
}
const upload = (agent: Agent, deviceId: string, shade: number) =>
	agent
		.put(api(`/displays/${deviceId}/assets/logo`))
		.set('content-type', 'image/png')
		.send(png(shade))
		.expect(200)
const publish = (agent: Agent, libraryId: string, title: string) =>
	agent.post(api('/community')).send({ libraryId, title, tags: ['reto-reloj'] })

describe('biblioteca', () => {
	it('se usa sin pantalla y es privada', async () => {
		const ana = await registered()
		const eva = await registered()
		const item = await ana.agent
			.post(api('/library'))
			.send({ template: template('reloj') })
			.expect(201)
		expect(item.body.title).toBe('reloj')
		await ana.agent.get(api('/library')).expect(200)
		await eva.agent.get(api(`/library/${item.body.id}`)).expect(404)
		await eva.agent.delete(api(`/library/${item.body.id}`)).expect(404)
		await request(s.url).get(api('/library')).expect(401)
		await ana.agent
			.post(api('/library'))
			.send({ template: { id: 'mala' } })
			.expect(422)
	})

	it('al enviar a una pantalla renombra en vez de pisar, y reenviar actualiza la suya', async () => {
		const ana = await registered()
		const from = await screen(ana.agent)
		await upload(ana.agent, from, 10)
		const item = await ana.agent
			.post(api('/library'))
			.send({ template: template('reloj', 'con logo', 'logo'), deviceId: from })
			.expect(201)
		expect(Object.keys(item.body.assets)).toEqual(['logo'])

		const to = await screen(ana.agent)
		await upload(ana.agent, to, 200) // otra imagen con el mismo id
		await ana.agent
			.put(api(`/displays/${to}/template`))
			.send(template('reloj', 'la de la pantalla'))
			.expect(200)

		const apply = () => ana.agent.post(api(`/library/${item.body.id}/apply`)).send({ deviceId: to })
		expect((await apply().expect(200)).body.templateId).toBe('reloj-2')
		expect((await apply().expect(200)).body.templateId).toBe('reloj-2')
		const d = await ana.agent.get(api(`/displays/${to}`)).expect(200)
		expect(d.body.activeTemplateId).toBe('reloj-2')
		expect(d.body.assets.map((a: { id: string }) => a.id)).toEqual(['logo', 'logo-2'])
		expect(d.body.template.layers[0].items[1].asset).toBe('logo-2')
		const mine = await ana.agent.get(api(`/displays/${to}/templates/reloj`)).expect(200)
		expect(mine.body.layers[0].items[0].text).toBe('la de la pantalla')

		const eva = await registered()
		await eva.agent
			.post(api(`/library/${item.body.id}/apply`))
			.send({ deviceId: to })
			.expect(404)
	})
})

describe('galería y plaza', () => {
	it('publica, cuenta sin repetir, remezcla con crédito y modera después', async () => {
		const boss = await registered(true)
		const ana = await registered()
		const eva = await registered()
		const approve = (id: string) =>
			boss.agent
				.post(api(`/plaza/review/${id}`))
				.send({ status: 'published' })
				.expect(204)
		const item = await ana.agent
			.post(api('/library'))
			.send({ template: template('pomodoro') })
			.expect(201)
		const pub = await publish(ana.agent, item.body.id, 'Pomodoro Árbol').expect(201)
		expect(pub.body.status).toBe('pending')
		await eva.agent.get(api('/plaza')).expect(404)
		await eva.agent
			.post(api(`/plaza/review/${pub.body.id}`))
			.send({ status: 'hidden' })
			.expect(404)
		await approve(pub.body.id)

		// pública y sin correos; la búsqueda no distingue tildes
		const found = await request(s.url).get(api('/community?q=arbol%20pomo')).expect(200)
		expect(found.body).toHaveLength(1)
		expect(JSON.stringify(found.body)).not.toContain('@x.com')
		expect((await request(s.url).get(api('/community?q=%25')).expect(200)).body).toHaveLength(0)
		await request(s.url)
			.put(api(`/community/${pub.body.id}/like`))
			.expect(401)

		await eva.agent.put(api(`/community/${pub.body.id}/like`)).expect(204)
		await eva.agent.put(api(`/community/${pub.body.id}/like`)).expect(204)
		const got = await eva.agent.post(api(`/community/${pub.body.id}/install`)).expect(200)
		await eva.agent.post(api(`/community/${pub.body.id}/install`)).expect(200)
		const deviceId = await screen(eva.agent)
		await eva.agent
			.post(api(`/library/${got.body.id}/apply`))
			.send({ deviceId })
			.expect(200)
		const seen = await eva.agent.get(api(`/community/${pub.body.id}`)).expect(200)
		expect(seen.body).toMatchObject({ likes: 1, downloads: 1, inUse: 1, liked: true, mine: false })
		expect((await eva.agent.get(api('/library')).expect(200)).body).toHaveLength(1)

		await publish(eva.agent, got.body.id, 'Copia').expect(422)
		await eva.agent
			.patch(api(`/library/${got.body.id}`))
			.send({ template: template('pomodoro', 'mejorado') })
			.expect(200)
		const remix = await publish(eva.agent, got.body.id, 'Pomodoro de Eva').expect(201)
		expect(remix.body.status).toBe('pending') // también es la primera de Eva
		await approve(remix.body.id)
		const shown = await request(s.url)
			.get(api(`/community/${remix.body.id}`))
			.expect(200)
		expect(shown.body.remixOf).toMatchObject({ id: pub.body.id })

		// nadie toca lo ajeno
		await eva.agent.delete(api(`/community/${pub.body.id}`)).expect(404)
		await eva.agent
			.patch(api(`/community/${pub.body.id}`))
			.send({ hidden: true })
			.expect(404)
		await eva.agent
			.post(api(`/community/${pub.body.id}/comments`))
			.send({ body: 'Buena' })
			.expect(201)
		await eva.agent
			.post(api(`/community/${pub.body.id}/report`))
			.send({ reason: 'prueba' })
			.expect(201)

		// retirada por moderación: nadie más la ve y volver a publicarla no la devuelve sola
		await boss.agent
			.post(api(`/plaza/review/${remix.body.id}`))
			.send({ status: 'hidden' })
			.expect(204)
		await request(s.url)
			.get(api(`/community/${remix.body.id}`))
			.expect(404)
		expect((await publish(eva.agent, got.body.id, 'Otra vez').expect(201)).body.status).toBe('pending')
		const review = await boss.agent.get(api('/plaza/review')).expect(200)
		expect(review.body.pending.map((p: { id: string }) => p.id)).toContain(remix.body.id)
		await boss.agent
			.post(api(`/plaza/review/${remix.body.id}`))
			.send({ status: 'published' })
			.expect(204)

		await boss.agent
			.post(api('/plaza/challenges'))
			.send({ title: 'Tu mejor reloj', tag: 'reto-reloj', endsAt: '2030-01-01T00:00:00Z' })
			.expect(201)
		await boss.agent
			.post(api('/plaza/collections'))
			.send({ title: 'Primeros pasos', publicationIds: [pub.body.id] })
			.expect(201)
		await boss.agent.put(api(`/plaza/follow/${ana.id}`)).expect(204)
		const plaza = await boss.agent.get(api('/plaza')).expect(200)
		expect(plaza.body.challenges[0].entries).toBe(2)
		expect(plaza.body.collections[0].items).toHaveLength(1)
		expect(plaza.body.creators.find((c: { id: string }) => c.id === ana.id)).toMatchObject({
			likes: 1,
			downloads: 1,
			followed: true,
		})
		expect(plaza.body.activity.map((x: { kind: string }) => x.kind).sort()).toEqual([
			'comentario',
			'publicacion',
			'remezcla',
		])
		expect((await boss.agent.get(api('/auth/me')).expect(200)).body.admin).toBe(true)
		await request(s.url).get(api('/skills/juegos')).expect(200)
		await request(s.url).get(api('/skills/..%2F..%2FREADME')).expect(404)
	})
})

describe('revisión y favoritas', () => {
	it('la primera publicación de cada cuenta espera revisión; aprobada una, las siguientes salen directas', async () => {
		const boss = await registered(true)
		const ana = await registered()
		const add = async (who: Agent, id: string) =>
			(
				await who
					.post(api('/library'))
					.send({ template: template(id) })
					.expect(201)
			).body.id as string

		const first = await publish(ana.agent, await add(ana.agent, 'reloj'), 'Reloj de Ana').expect(201)
		expect(first.body).toMatchObject({ status: 'pending', official: false })
		await request(s.url)
			.get(api(`/community/${first.body.id}`))
			.expect(404)
		expect((await request(s.url).get(api('/community?q=reloj%20de%20ana')).expect(200)).body).toHaveLength(0)
		await ana.agent.get(api(`/community/${first.body.id}`)).expect(200) // su autora sí la ve

		// mientras no haya ninguna aprobada, la segunda también espera
		const second = await publish(ana.agent, await add(ana.agent, 'tablero'), 'Tablero de Ana').expect(201)
		expect(second.body.status).toBe('pending')
		const queue = await boss.agent.get(api('/plaza/review')).expect(200)
		expect(queue.body.pending.map((p: { id: string }) => p.id)).toEqual(
			expect.arrayContaining([first.body.id, second.body.id]),
		)

		await boss.agent
			.post(api(`/plaza/review/${first.body.id}`))
			.send({ status: 'published' })
			.expect(204)
		await request(s.url)
			.get(api(`/community/${first.body.id}`))
			.expect(200)
		const third = await publish(ana.agent, await add(ana.agent, 'mascota'), 'Mascota de Ana').expect(201)
		expect(third.body.status).toBe('published')

		// las de un administrador salen directas y con sello de oficiales
		const official = await publish(boss.agent, await add(boss.agent, 'flappy'), 'Flappy').expect(201)
		expect(official.body).toMatchObject({ status: 'published', official: true })
		const listed = await request(s.url).get(api('/community?q=flappy')).expect(200)
		expect(listed.body[0]).toMatchObject({ id: official.body.id, official: true })
	})

	it('favoritas: solo las que me gustan', async () => {
		const boss = await registered(true)
		const eva = await registered()
		const item = await boss.agent
			.post(api('/library'))
			.send({ template: template('orbita') })
			.expect(201)
		const pub = await publish(boss.agent, item.body.id, 'Órbita favorita').expect(201)
		expect((await eva.agent.get(api('/community?liked=true')).expect(200)).body).toHaveLength(0)
		await eva.agent.put(api(`/community/${pub.body.id}/like`)).expect(204)
		const mine = await eva.agent.get(api('/community?liked=true')).expect(200)
		expect(mine.body.map((p: { id: string }) => p.id)).toEqual([pub.body.id])
	})
})
