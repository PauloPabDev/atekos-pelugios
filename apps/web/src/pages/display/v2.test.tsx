import { fireEvent, screen } from '@testing-library/react'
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

test('la cabecera de una 1.x se marca como histórica, y en el móvil solo «1.x» para que quepa el nombre', async () => {
	mockDisplay({})
	renderApp(page)

	const extra = await screen.findByText('(histórico)')
	expect(extra).toHaveClass('max-sm:sr-only')
	expect(extra.parentElement).toHaveTextContent('1.x (histórico)')
})
