import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import flappy from '../../../examples-v2/flappy.json'
import { base, detail, mockDisplay, page } from '../../../test/display'
import { renderApp } from '../../../test/utils'

const v2 = {
	...detail,
	protocol: 2,
	online: true,
	activeTemplateId: 'inicio',
	template: { id: 'inicio', vars: {}, layers: [{ id: 'fondo', items: [] }] },
	templates: [
		{ id: 'flappy', version: 2, rev: '0'.repeat(16) },
		{ id: 'inicio', version: 1, rev: '1'.repeat(16) },
	],
	vars: {},
	assets: [],
}
const mock = (extra: Parameters<typeof mockDisplay>[0] = {}) =>
	mockDisplay({
		[`GET ${base}`]: () => ({ body: v2 }),
		[`GET ${base}/state`]: () => ({ body: { online: true, state: null, at: null } }),
		[`GET ${base}/constants`]: () => ({ body: { constants: { mesa: 4 } } }),
		...extra,
	})
const sent = (fetch: ReturnType<typeof mock>, key: string) =>
	JSON.parse(String(fetch.mock.calls.find(([url, init]) => `${init?.method} ${url}` === key)![1]!.body))

beforeEach(() => {
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
		createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
		putImageData: () => {},
	} as unknown as CanvasRenderingContext2D)
})

test('dibujar, mover con el teclado, deshacer, y guardar lo que se ve', async () => {
	const fetch = mock({ [`PUT ${base}/template`]: () => ({ body: v2 }) })
	renderApp(`${page}/plantillas`)

	const canvas = await screen.findByRole('img', { name: 'Lienzo de la plantilla' })
	const at = (type: 'pointerDown' | 'pointerMove' | 'pointerUp', x: number, y: number) =>
		fireEvent[type](canvas, { clientX: x, clientY: y, pointerId: 1, button: 0 })
	// jsdom no mide ni manda coordenadas en PointerEvent
	vi.stubGlobal('PointerEvent', MouseEvent)

	await userEvent.click(screen.getByRole('button', { name: 'Rectángulo' }))
	at('pointerDown', 10, 10)
	at('pointerMove', 20, 15)
	at('pointerMove', 29, 19)
	at('pointerUp', 29, 19)
	const elements = screen.getByRole('region', { name: 'Elementos' })
	expect(within(elements).getByRole('button', { name: 'Rectángulo 1' })).toBeInTheDocument()

	fireEvent.keyDown(screen.getByLabelText(/^Lienzo: las flechas/), { key: 'ArrowRight', shiftKey: true })
	const x = within(screen.getByRole('region', { name: 'Propiedades' })).getByLabelText('x')
	expect(x).toHaveValue('20')
	await userEvent.click(screen.getByRole('button', { name: 'Deshacer' }))
	// el arrastre entero era un solo paso
	await userEvent.click(screen.getByRole('button', { name: 'Deshacer' }))
	expect(within(elements).queryByRole('button', { name: 'Rectángulo 1' })).not.toBeInTheDocument()
	await userEvent.click(screen.getByRole('button', { name: 'Rehacer' }))

	await userEvent.click(screen.getByRole('button', { name: 'Guardar y enviar a la pantalla' }))
	await screen.findByText('Guardada.')
	expect(sent(fetch, `PUT ${base}/template`).layers[0].items).toEqual([
		{ type: 'rect', x: 10, y: 10, w: 20, h: 10, fill: '#ffffff' },
	])
})

test('las capas y las propiedades se editan y llegan al código; lo que no vale se marca con su ruta', async () => {
	mock()
	renderApp(`${page}/plantillas`)

	await userEvent.click(await screen.findByRole('button', { name: 'Añadir capa' }))
	const name = screen.getByLabelText(/^Nombre de la capa/)
	await userEvent.clear(name)
	await userEvent.type(name, 'cielo{Enter}')
	await userEvent.click(screen.getByRole('button', { name: 'Ocultar cielo' }))
	await userEvent.click(screen.getByRole('button', { name: 'Bajar capa cielo' }))
	await userEvent.selectOptions(screen.getByLabelText('Añadir elemento'), 'text')
	const size = screen.getByLabelText('Tamaño')
	await userEvent.clear(size)
	await userEvent.type(size, '999{Enter}')
	expect(screen.getByRole('alert')).toHaveTextContent('/layers/0/items/0/size')

	await userEvent.click(screen.getByRole('button', { name: 'Código' }))
	const code = JSON.parse((screen.getByLabelText('Plantilla (JSON)') as HTMLTextAreaElement).value)
	expect(code.layers.map((l: { id: string }) => l.id)).toEqual(['cielo', 'fondo'])
	expect(code.layers[0]).toMatchObject({ show: false, items: [{ type: 'text', size: 999 }] })
})

test('Control: el formulario sale de la plantilla, con presets, constantes y brillo', async () => {
	const fetch = mock({
		[`GET ${base}`]: () => ({ body: { ...v2, activeTemplateId: 'flappy', template: flappy } }),
		[`PATCH ${base}/vars`]: () => ({ body: { vars: {} } }),
		[`POST ${base}/events`]: () => ({ status: 202, body: { ok: true } }),
		[`PUT ${base}/constants`]: () => ({ body: { constants: { mesa: 5 } } }),
		[`POST ${base}/commands`]: () => ({ status: 202, body: { ok: true } }),
	})
	renderApp(`${page}/control`)

	const vel = await screen.findByLabelText('Velocidad')
	await userEvent.clear(vel)
	await userEvent.type(vel, '5')
	await userEvent.click(screen.getByRole('button', { name: 'Enviar datos' }))
	await screen.findByText('Datos enviados.')
	expect(sent(fetch, `PATCH ${base}/vars`)).toEqual({ vel: 5 })

	await userEvent.click(screen.getByRole('button', { name: 'Reiniciar' }))
	await waitFor(() => expect(sent(fetch, `POST ${base}/events`)).toEqual({ name: 'reiniciar' }))

	const mesa = await screen.findByLabelText('Valor de mesa')
	await userEvent.clear(mesa)
	await userEvent.type(mesa, '5')
	await userEvent.click(screen.getByRole('button', { name: 'Guardar constantes' }))
	await screen.findByText('Constantes guardadas.')
	expect(sent(fetch, `PUT ${base}/constants`)).toEqual({ constants: { mesa: 5 } })

	await userEvent.click(screen.getByRole('button', { name: 'Aplicar brillo' }))
	await waitFor(() => expect(sent(fetch, `POST ${base}/commands`)).toEqual({ type: 'display.brightness', percent: 25 }))
})

test('En vivo enseña lo que informa la placa y el historial reenvía y abre plantillas', async () => {
	const state = {
		type: 'state',
		tpl: { id: 'inicio', rev: '1'.repeat(16) },
		vars: { puntos: 7 },
		z: {},
		rot: 90,
		brightness: 18,
		fps: 19,
		errors: 2,
		uptime: 120,
	}
	const fetch = mock({
		[`GET ${base}/state`]: () => ({ body: { online: true, state, at: new Date().toISOString() } }),
		[`PATCH ${base}`]: () => ({ body: {} }),
		[`GET ${base}/templates/flappy`]: () => ({ body: flappy }),
	})
	renderApp(page)

	expect(await screen.findByText('puntos')).toBeInTheDocument()
	expect(screen.getByText('18 %')).toBeInTheDocument()
	expect(screen.getByText(/Reconstrucción a partir del estado/)).toBeInTheDocument()

	await userEvent.click(screen.getByRole('link', { name: 'Historial' }))
	expect(await screen.findByText('En la pantalla')).toBeInTheDocument()
	await userEvent.click(screen.getByRole('button', { name: 'Reenviar inicio' }))
	await screen.findByText('Enviada «inicio».')
	expect(sent(fetch, `PATCH ${base}`)).toEqual({ activeTemplateId: 'inicio' })

	await userEvent.click(screen.getByRole('link', { name: 'Abrir flappy' }))
	expect(await screen.findByRole('button', { name: 'pajaro' })).toBeInTheDocument()
})

test('un ejemplo no pisa una plantilla guardada con el mismo id', async () => {
	mock()
	renderApp(`${page}/plantillas`)

	await userEvent.selectOptions(await screen.findByLabelText('Partir de un ejemplo'), 'flappy')
	expect(screen.getByLabelText('Id de la plantilla')).toHaveValue('flappy-2')
})

test('el historial desactiva una plantilla y sube varios archivos sin activarlos ni pisar ids', async () => {
	const fetch = mock({
		[`PATCH ${base}/templates/flappy`]: () => ({ body: {} }),
		[`PUT ${base}/template?activate=false`]: () => ({ body: v2 }),
	})
	renderApp(`${page}/historial`)

	await userEvent.click(await screen.findByRole('button', { name: 'Desactivar flappy' }))
	expect(sent(fetch, `PATCH ${base}/templates/flappy`)).toEqual({ enabled: false })

	const file = (name: string, id: string) =>
		new File([JSON.stringify({ id, layers: [] })], name, { type: 'application/json' })
	await userEvent.upload(screen.getByLabelText('Subir archivos .json'), [
		file('a.json', 'flappy'),
		file('b.json', 'nueva'),
		new File(['{'], 'rota.json', { type: 'application/json' }),
	])
	expect(await screen.findByText(/Guardadas: flappy-2, nueva\./)).toBeInTheDocument()
	expect(screen.getByText(/rota\.json/)).toBeInTheDocument()
})

test('memoria de la placa en «En vivo» y tamaño de la plantilla en el editor', async () => {
	const info = {
		limits: { tpl: 40, msg: 1000, assets: 1_048_576, vars: 128, nodes: 4096, keys: 512 },
		mem: { heap: 102_400, block: 65_536, fs: 1_536_000, arena: 40_960, state: 8192 },
	}
	mock({ [`GET ${base}`]: () => ({ body: { ...v2, info } }) })
	renderApp(page)

	const card = await screen.findByRole('region', { name: 'Memoria de la placa' })
	expect(within(card).getByText('100 KB (bloque mayor: 64 KB)')).toBeInTheDocument()
	expect(within(card).getByText('1500 KB')).toBeInTheDocument()

	await userEvent.click(screen.getByRole('link', { name: 'Editor' }))
	expect(await screen.findByText(/y la placa admite 40 B/)).toBeInTheDocument()
})
