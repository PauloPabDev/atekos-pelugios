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
	vars: { mensaje: 'HOLA' },
	assets: [],
}
const mock = (extra: Parameters<typeof mockDisplay>[0] = {}) =>
	mockDisplay({ [`GET ${base}`]: () => ({ body: v2 }), ...extra })

// jsdom no implementa el canvas
const put = vi.fn()
beforeEach(() => {
	put.mockClear()
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
		createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
		putImageData: put,
	} as unknown as CanvasRenderingContext2D)
})

test('En vivo pinta el canvas, BOOT actúa solo en local y el evento se envía', async () => {
	const fetch = mock({ [`POST ${base}/events`]: () => ({ status: 202, body: { ok: true } }) })
	renderApp(page)

	await screen.findByRole('img', { name: 'Vista previa de la pantalla' })
	await waitFor(() => expect(put).toHaveBeenCalled())
	const calls = fetch.mock.calls.length
	await userEvent.click(screen.getByRole('button', { name: 'BOOT largo' }))
	expect(fetch.mock.calls.slice(calls).every(([, init]) => init?.method !== 'POST')).toBe(true)

	await userEvent.type(screen.getByLabelText('Nombre del evento'), 'amor')
	await userEvent.click(screen.getByRole('button', { name: 'Enviar evento' }))
	expect(await screen.findByText('Evento enviado.')).toBeInTheDocument()
	expect(fetch).toHaveBeenCalledWith(`${base}/events`, expect.objectContaining({ body: '{"name":"amor"}' }))

	// Un JSON mal escrito después no deja el «enviado» del intento anterior
	await userEvent.type(screen.getByLabelText('Variables (JSON, opcional)'), '{{mal')
	await userEvent.click(screen.getByRole('button', { name: 'Enviar evento' }))
	expect(screen.getByRole('alert')).toHaveTextContent('No es JSON válido')
	await waitFor(() => expect(screen.queryByText('Evento enviado.')).not.toBeInTheDocument())
})

test('el editor muestra los issues con ruta y pista, parte de un ejemplo y guarda', async () => {
	const fetch = mock({ [`PUT ${base}/template`]: () => ({ body: v2 }) })
	renderApp(`${page}/plantillas`)

	const editor = await screen.findByLabelText('Plantilla (JSON)')
	fireEvent.change(editor, { target: { value: '{"id":"x","layers":[{"id":"a","items":[{"type":"nada"}]}]}' } })
	expect(screen.getByRole('alert')).toHaveTextContent(/\/layers\/0\/items\/0\/type: .+ \(.+\)/)
	expect(screen.getByRole('button', { name: 'Guardar y activar' })).toBeDisabled()

	await userEvent.selectOptions(screen.getByLabelText('Partir de un ejemplo'), 'ventas')
	expect(screen.queryByRole('alert')).not.toBeInTheDocument()
	await userEvent.click(screen.getByRole('button', { name: 'Guardar y activar' }))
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
	await userEvent.type(screen.getByLabelText('Id de la imagen'), 'logo')
	await userEvent.upload(screen.getByLabelText('Archivo PNG o JPEG'), file)
	// jsdom no valida el `required` de un input file con ficheros simulados: se envía el formulario directamente
	fireEvent.submit(screen.getByRole('form', { name: 'Subir imagen' }))
	await waitFor(() =>
		expect(fetch).toHaveBeenCalledWith(
			`${base}/assets/logo`,
			expect.objectContaining({ method: 'PUT', headers: { 'content-type': 'image/png' } }),
		),
	)
})

test('la cabecera de una 1.x se marca como histórica, y en el móvil solo «1.x» para que quepa el nombre', async () => {
	mockDisplay({})
	renderApp(page)

	const extra = await screen.findByText('(histórico)')
	expect(extra).toHaveClass('max-sm:sr-only')
	expect(extra.parentElement).toHaveTextContent('1.x (histórico)')
})
