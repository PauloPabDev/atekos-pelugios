import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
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

test('un ejemplo no pisa una plantilla guardada con el mismo id', async () => {
	mock()
	renderApp(`${page}/plantillas`)

	await userEvent.selectOptions(await screen.findByLabelText('Partir de un ejemplo'), 'flappy')
	expect(screen.getByLabelText('Id de la plantilla')).toHaveValue('flappy-2')
})

test('el modo avanzado desactiva una plantilla y sube varios archivos sin activarlos ni pisar ids', async () => {
	const fetch = mock({
		[`PATCH ${base}/templates/flappy`]: () => ({ body: {} }),
		[`PUT ${base}/template?activate=false`]: () => ({ body: v2 }),
	})
	renderApp(`${page}/plantilla`)

	await userEvent.click(await screen.findByRole('button', { name: 'Deshabilitar flappy' }))
	expect(sent(fetch, `PATCH ${base}/templates/flappy`)).toEqual({ enabled: false })

	const file = (name: string, id: string) =>
		new File([JSON.stringify({ id, layers: [] })], name, { type: 'application/json' })
	await userEvent.upload(screen.getByLabelText('Subir plantillas (.json)'), [
		file('a.json', 'flappy'),
		file('b.json', 'nueva'),
		new File(['{'], 'rota.json', { type: 'application/json' }),
	])
	expect(await screen.findByText(/Guardadas: flappy-2, nueva\./)).toBeInTheDocument()
	expect(screen.getByText(/rota\.json/)).toBeInTheDocument()
})

test('la memoria de la placa sale en Ajustes y el tamaño de la plantilla en el editor', async () => {
	const info = {
		limits: { tpl: 40, msg: 1000, assets: 1_048_576, vars: 128, nodes: 4096, keys: 512 },
		mem: { heap: 102_400, block: 65_536, fs: 1_536_000, arena: 40_960, state: 8192 },
	}
	mock({ [`GET ${base}`]: () => ({ body: { ...v2, info } }) })
	renderApp(`${page}/ajustes`)

	const card = await screen.findByRole('region', { name: 'Memoria de la placa' })
	expect(within(card).getByText('100 KB (bloque mayor: 64 KB)')).toBeInTheDocument()
	expect(within(card).getByText('1500 KB')).toBeInTheDocument()
})

test('el editor avanzado enseña el tope de la plantilla que admite la placa', async () => {
	const info = { limits: { tpl: 40, msg: 1000, assets: 1_048_576, vars: 128, nodes: 4096, keys: 512 } }
	mock({ [`GET ${base}`]: () => ({ body: { ...v2, info } }) })
	renderApp(`${page}/plantillas`)

	expect(await screen.findByText(/y la placa admite 40 B/)).toBeInTheDocument()
})
