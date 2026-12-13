import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { base, detail, mockDisplay, page } from '../../test/display'
import { renderApp } from '../../test/utils'

const v2 = {
	...detail,
	protocol: 2,
	online: true,
	template: { id: 'inicio', vars: { mensaje: '' }, layers: [] },
	templates: [{ id: 'inicio', version: 1, rev: '0'.repeat(16) }],
	vars: { mensaje: 'HOLA' },
	assets: [],
}
const mock = (extra: Parameters<typeof mockDisplay>[0] = {}) =>
	mockDisplay({
		[`GET ${base}`]: () => ({ body: v2 }),
		[`GET ${base}/state`]: () => ({ body: { online: true, state: null, at: null } }),
		[`GET ${base}/constants`]: () => ({ body: { constants: {} } }),
		...extra,
	})

// jsdom no implementa el canvas
const put = vi.fn()
beforeEach(() => {
	put.mockClear()
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
		createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
		putImageData: put,
	} as unknown as CanvasRenderingContext2D)
})

test('En vivo avisa de que aún no hay estado y Control envía un mensaje propio', async () => {
	const fetch = mock({ [`POST ${base}/events`]: () => ({ status: 202, body: { ok: true } }) })
	renderApp(page)

	await screen.findByRole('img', { name: 'Vista previa de la pantalla' })
	await waitFor(() => expect(put).toHaveBeenCalled())
	expect(screen.getByText(/aún no ha informado su estado/)).toBeInTheDocument()

	await userEvent.click(screen.getByRole('link', { name: 'Control' }))
	await userEvent.type(await screen.findByLabelText('Nombre del evento (opcional)'), 'amor')
	await userEvent.click(screen.getByRole('button', { name: 'Enviar mensaje' }))
	expect(await screen.findByText('Mensaje enviado.')).toBeInTheDocument()
	expect(fetch).toHaveBeenCalledWith(`${base}/events`, expect.objectContaining({ body: '{"name":"amor"}' }))

	// Un JSON mal escrito después no deja el «enviado» del intento anterior
	await userEvent.type(screen.getByLabelText('Variables (JSON, opcional)'), '{{mal')
	await userEvent.click(screen.getByRole('button', { name: 'Enviar mensaje' }))
	expect(screen.getByRole('alert')).toHaveTextContent('No es JSON válido')
	await waitFor(() => expect(screen.queryByText('Mensaje enviado.')).not.toBeInTheDocument())
})

test('el editor muestra los issues con ruta y pista, parte de un ejemplo y guarda', async () => {
	const fetch = mock({ [`PUT ${base}/template`]: () => ({ body: v2 }) })
	renderApp(`${page}/plantillas`)

	await userEvent.click(await screen.findByRole('button', { name: 'Código' }))
	const editor = await screen.findByLabelText('Plantilla (JSON)')
	fireEvent.change(editor, { target: { value: '{"id":"x","layers":[{"id":"a","items":[{"type":"nada"}]}]}' } })
	expect(screen.getByRole('alert')).toHaveTextContent(/\/layers\/0\/items\/0\/type: .+ \(.+\)/)
	expect(screen.getByRole('button', { name: 'Guardar y enviar a la pantalla' })).toBeDisabled()

	await userEvent.selectOptions(screen.getByLabelText('Partir de un ejemplo'), 'ventas')
	expect(screen.queryByRole('alert')).not.toBeInTheDocument()
	await userEvent.click(screen.getByRole('button', { name: 'Guardar y enviar a la pantalla' }))
	expect(await screen.findByText('Guardada.')).toBeInTheDocument()
	expect(fetch).toHaveBeenCalledWith(`${base}/template`, expect.objectContaining({ method: 'PUT' }))
})

test('en Ajustes se añade un webhook y su secreto se muestra una vez', async () => {
	const url = 'https://ejemplo.com/hook'
	const fetch = mock({
		[`GET ${base}/hooks`]: () => ({ body: [] }),
		[`PUT ${base}/hooks`]: () => ({ body: [{ event: 'amor', url, secret: 'whsec_abc' }] }),
	})
	renderApp(`${page}/ajustes`)

	await userEvent.click(await screen.findByRole('button', { name: 'Añadir webhook' }))
	await userEvent.type(screen.getByLabelText('Evento 1'), 'amor')
	await userEvent.type(screen.getByLabelText('URL 1'), url)
	await userEvent.click(screen.getByRole('button', { name: 'Guardar webhooks' }))

	expect(await screen.findByText('whsec_abc')).toBeInTheDocument()
	expect(fetch).toHaveBeenCalledWith(
		`${base}/hooks`,
		expect.objectContaining({ method: 'PUT', body: JSON.stringify([{ event: 'amor', url }]) }),
	)
})

test('cambiar una variable hace PATCH y subir una imagen la manda sin convertir a JSON', async () => {
	const fetch = mock({
		[`PATCH ${base}/vars`]: () => ({ body: { vars: {} } }),
		[`PUT ${base}/assets/logo`]: () => ({ body: {} }),
	})
	renderApp(`${page}/datos`)

	await userEvent.type(await screen.findByLabelText('Valor de mensaje'), '!')
	await userEvent.click(screen.getByRole('button', { name: 'Enviar a la pantalla' }))
	expect(fetch).toHaveBeenCalledWith(`${base}/vars`, expect.objectContaining({ body: '{"mensaje":"HOLA!"}' }))

	const file = new File(['x'], 'logo.png', { type: 'image/png' })
	await userEvent.type(screen.getByLabelText(/^Id \(opcional/), 'logo')
	await userEvent.upload(screen.getByLabelText(/^Archivos PNG o JPEG/), file)
	// jsdom no valida el `required` de un input file con ficheros simulados: se envía el formulario directamente
	fireEvent.submit(screen.getByRole('form', { name: 'Subir imagen' }))
	await waitFor(() =>
		expect(fetch).toHaveBeenCalledWith(
			`${base}/assets/logo`,
			expect.objectContaining({ method: 'PUT', headers: { 'content-type': 'image/png' } }),
		),
	)
})

test('varias imágenes a la vez: el id sale del nombre del archivo y no pisa ninguno', async () => {
	const fetch = mock({
		[`PUT ${base}/assets/mi-foto`]: () => ({ body: {} }),
		[`PUT ${base}/assets/mi-foto-2`]: () => ({ body: {} }),
	})
	renderApp(`${page}/datos`)

	const file = (name: string) => new File(['x'], name, { type: 'image/png' })
	await userEvent.upload(
		await screen.findByLabelText(/^Archivos PNG o JPEG/),
		[file('Mi Foto.png'), file('mi_foto.png'), file('mi foto.png')].filter((_, i) => i !== 1),
	)
	fireEvent.submit(screen.getByRole('form', { name: 'Subir imagen' }))

	expect(await screen.findByText('Subidas: mi-foto, mi-foto-2.')).toBeInTheDocument()
	expect(fetch).toHaveBeenCalledWith(`${base}/assets/mi-foto-2`, expect.objectContaining({ method: 'PUT' }))
})

test('la cabecera de una 1.x se marca como histórica, y en el móvil solo «1.x» para que quepa el nombre', async () => {
	mockDisplay({})
	renderApp(page)

	const extra = await screen.findByText('(histórico)')
	expect(extra).toHaveClass('max-sm:sr-only')
	expect(extra.parentElement).toHaveTextContent('1.x (histórico)')
})
