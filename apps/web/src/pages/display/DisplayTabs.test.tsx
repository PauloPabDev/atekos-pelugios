import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { base, detail, mockDisplay, page } from '../../test/display'
import { FakeSource, live, stubEventSource } from '../../test/live'
import { renderApp } from '../../test/utils'

// El detalle de una pantalla 2.x (pestañas Pantalla, Plantilla, Acciones, Actividad y Ajustes)
const template = {
	id: 'inicio',
	vars: { mensaje: '', nivel: 5, luz: false, color: '#ff0000', modo: 'a' },
	layers: [],
	rules: [
		{ on: 'btn0.short', do: [{ send: 'pulsado' }] },
		{ on: 'event', name: 'reiniciar', do: [{ set: { nivel: 0 } }] },
	],
	ui: {
		desc: 'Un mensaje y una luz',
		buttons: { 'btn0.short': 'Manda «pulsado»' },
		inputs: {
			mensaje: { type: 'text', label: 'Mensaje' },
			nivel: { type: 'number', label: 'Nivel', min: 0, max: 10 },
			luz: { type: 'bool', label: 'Luz' },
			color: { type: 'color', label: 'Color' },
			modo: { type: 'text', label: 'Modo', options: ['a', 'b'] },
		},
		presets: [
			{ name: 'Encender luz', vars: { luz: true } },
			{ name: 'Reiniciar', event: 'reiniciar' },
		],
	},
}
const v2 = {
	...detail,
	id: 'd1',
	protocol: 2,
	online: true,
	template,
	templates: [
		{ id: 'inicio', version: 1, rev: '0'.repeat(16) },
		{ id: 'noche', version: 1, rev: '1'.repeat(16) },
	],
	vars: { mensaje: 'HOLA', nivel: 5 } as Record<string, unknown>,
	assets: [] as unknown[],
	docs: { short: 'Un mensaje y una luz', hasInstructions: false },
}
const docs = {
	templateId: 'inicio',
	title: 'inicio',
	short: 'Un mensaje y una luz',
	vars: [
		{ name: 'mensaje', type: 'text', initial: '', persist: false, label: 'Mensaje', example: 'Hola' },
		{ name: 'nivel', type: 'number', initial: 5, persist: false, min: 0, max: 10, label: 'Nivel', example: 6 },
		{ name: 'luz', type: 'bool', initial: false, persist: false, label: 'Luz', example: true },
		{ name: 'color', type: 'color', initial: '#ff0000', persist: false, label: 'Color', example: '#00ff00' },
		{ name: 'modo', type: 'text', initial: 'a', persist: false, label: 'Modo', options: ['a', 'b'], example: 'b' },
	],
	lists: [],
	listens: [{ event: 'reiniciar' }],
	sends: [{ event: 'pulsado', fields: [] }],
	buttons: [{ trigger: 'btn0.short', label: 'Manda «pulsado»' }],
	presets: [
		{ name: 'Encender luz', vars: { luz: true } },
		{ name: 'Reiniciar', event: 'reiniciar' },
	],
}
const ok = { status: 202, body: { ok: true } }
const mock = (extra: Parameters<typeof mockDisplay>[0] = {}) =>
	mockDisplay({
		[`GET ${base}`]: () => ({ body: v2 }),
		[`GET ${base}/docs`]: () => ({ body: docs }),
		[`GET ${base}/state`]: () => ({ body: { online: true, state: null, at: null } }),
		[`GET ${base}/constants`]: () => ({ body: { constants: {} } }),
		[`GET ${base}/actions`]: () => ({ body: [] }),
		[`GET ${base}/actions/deliveries`]: () => ({ body: [] }),
		[`GET ${base}/members`]: () => ({ body: { members: [], paused: false, activity: [] } }),
		[`GET ${base}/events?kind=all&limit=100`]: () => ({ body: [] }),
		...extra,
	})
const sent = (fetch: ReturnType<typeof mock>, key: string) =>
	JSON.parse(String(fetch.mock.calls.find(([url, init]) => `${init?.method ?? 'GET'} ${url}` === key)![1]!.body))
const lastSent = (fetch: ReturnType<typeof mock>, key: string) =>
	JSON.parse(
		String(fetch.mock.calls.filter(([url, init]) => `${init?.method ?? 'GET'} ${url}` === key).at(-1)![1]!.body),
	)
const called = (fetch: ReturnType<typeof mock>, key: string) =>
	fetch.mock.calls.some(([url, init]) => `${init?.method ?? 'GET'} ${url}` === key)

beforeEach(() => {
	stubEventSource()
	// jsdom no implementa el canvas
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
		createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
		putImageData: () => {},
	} as unknown as CanvasRenderingContext2D)
})

test('la cabecera dice si está en línea, qué plantilla usa y la señal que informa la placa', async () => {
	mock()
	renderApp(page)

	expect(await screen.findByText('En línea')).toBeInTheDocument()
	const bar = screen.getByRole('navigation', { name: 'Esta pantalla' })
	expect(
		within(bar)
			.getAllByRole('link')
			.map((a) => a.textContent),
	).toEqual(['Ahora', 'Plantillas', 'Compartir', 'Conectar', 'Ajustes'])
	expect(within(bar).getByRole('link', { name: 'Ahora' })).toHaveAttribute('aria-current', 'page')
	await userEvent.click(within(bar).getByRole('link', { name: 'Ajustes' }))
	expect(await screen.findByText('Un mensaje y una luz', { exact: false })).toBeInTheDocument()

	// sin sondeo: el flujo en vivo trae la señal
	FakeSource.last.emit('snapshot', { displays: [live({ id: 'd1', fw: '2.4.0' })] })
	FakeSource.last.emit('info', { displayId: 'd1', rssi: -84 })
	expect(await screen.findByRole('img', { name: 'Señal WiFi débil' })).toBeInTheDocument()
	expect(screen.getByText('Firmware 2.4.0')).toBeInTheDocument()
})

// Una palabra de la frase, por el nombre de su dato
const word = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}:`) })

test('Datos en vivo: la frase dice cada dato; la palabra lo cambia, sale solo y avisa que llegó', async () => {
	const patched: Record<string, unknown>[] = []
	const fetch = mock({
		// lo guardado sigue a lo que se manda, como en la API
		[`GET ${base}`]: () => ({ body: { ...v2, vars: Object.assign({}, v2.vars, ...patched) } }),
		[`PATCH ${base}/vars`]: (init) => {
			patched.push(JSON.parse(String(init?.body)))
			return { body: { vars: {} } }
		},
		// la placa contesta con lo último que se le mandó
		[`GET ${base}/state?wait=1`]: () => ({
			body: { online: true, at: 'x', fresh: true, state: { vars: Object.assign({}, ...patched) } },
		}),
	})
	renderApp(page)

	// sin frase propia, se arma con las etiquetas
	await screen.findByRole('button', { name: 'Nivel: 5. Toca para cambiar' })
	expect(word('Mensaje')).toHaveTextContent('HOLA')
	expect(word('Luz')).toHaveAttribute('aria-pressed', 'false')
	expect(word('Color')).toHaveTextContent('#FF0000')
	expect(screen.queryByRole('button', { name: /Enviar (Nivel|todo)/ })).not.toBeInTheDocument()

	// número con rango, en la bandeja
	await userEvent.click(word('Nivel'))
	const nivel = screen.getByRole('spinbutton', { name: 'Nivel' })
	expect(nivel).toHaveAttribute('max', '10')

	// fuera de rango: no se envía y se explica
	await userEvent.clear(nivel)
	await userEvent.type(nivel, '11')
	expect(screen.getByRole('alert')).toHaveTextContent('fuera del rango 0 a 10')
	expect(patched).toEqual([])

	await userEvent.clear(nivel)
	await userEvent.type(nivel, '7')
	expect(await screen.findByText('✓ Llegó a la pantalla', {}, { timeout: 3000 })).toBeInTheDocument()
	expect(patched).toEqual([{ nivel: 7 }])
	// el ejemplo listo para copiar sigue ahí
	expect(screen.getByText(/curl -X PATCH/)).toHaveTextContent('"nivel":6')
	await userEvent.click(screen.getByRole('button', { name: 'Listo' }))
	expect(word('Nivel')).toHaveFocus()

	// varios seguidos: la palabra sí/no, las opciones y el texto, sin pasar de un envío por segundo
	await userEvent.click(word('Luz'))
	await userEvent.click(word('Modo'))
	await userEvent.click(within(screen.getByRole('group', { name: 'Modo' })).getByRole('button', { name: 'b' }))
	await userEvent.click(word('Mensaje'))
	const mensaje = screen.getByRole('textbox', { name: 'Mensaje' })
	await userEvent.clear(mensaje)
	await userEvent.type(mensaje, 'Adiós{Enter}')
	await waitFor(
		() => expect(Object.assign({}, ...patched)).toEqual({ nivel: 7, luz: true, modo: 'b', mensaje: 'Adiós' }),
		{ timeout: 4000 },
	)
	expect(patched.length).toBeLessThanOrEqual(3)
	expect(fetch).toHaveBeenCalled()
}, 15_000)

test('con frase propia la pantalla se dice así, y lo que no nombra va debajo', async () => {
	const t = { ...template, ui: { ...template.ui, frase: 'Dice {mensaje} con {nivel}.' } }
	mock({ [`GET ${base}`]: () => ({ body: { ...v2, template: t } }) })
	renderApp(page)

	await screen.findByRole('button', { name: 'Mensaje: HOLA. Toca para cambiar' })
	expect(screen.getByText(/Dice/).textContent).toBe('Dice HOLA con 5.')
	const rest = screen.getByRole('list', { name: 'Más datos' })
	expect(within(rest).getAllByRole('listitem')).toHaveLength(3)
})

test('si el envío falla lo dice y «Reintentar» lo manda', async () => {
	let fail = true
	const fetch = mock({
		[`GET ${base}`]: () => ({ body: { ...v2, online: false } }),
		[`PATCH ${base}/vars`]: () => (fail ? { status: 500, body: { error: 'internal' } } : { body: { vars: {} } }),
	})
	renderApp(page)

	await userEvent.click(await screen.findByRole('button', { name: /^Luz:/ }))
	expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo enviar el cambio.')
	expect(word('Luz')).toHaveAttribute('aria-pressed', 'true')
	fail = false
	await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
	expect(
		await screen.findByText('✓ Guardado. Llegará cuando la pantalla se conecte', {}, { timeout: 3000 }),
	).toBeInTheDocument()
	expect(lastSent(fetch, `PATCH ${base}/vars`)).toEqual({ luz: true })
})

test('los atajos mandan sus variables o su evento', async () => {
	const fetch = mock({
		[`PATCH ${base}/vars`]: () => ({ body: { vars: {} } }),
		[`POST ${base}/events`]: () => ok,
	})
	renderApp(page)

	await userEvent.click(await screen.findByRole('button', { name: 'Encender luz' }))
	await waitFor(() => expect(sent(fetch, `PATCH ${base}/vars`)).toEqual({ luz: true }))
	await userEvent.click(screen.getByRole('button', { name: 'Reiniciar' }))
	await waitFor(() => expect(sent(fetch, `POST ${base}/events`)).toEqual({ name: 'reiniciar' }))
})

test('lo que llega en vivo actualiza los campos sin pisar lo que estás escribiendo', async () => {
	let vars = { mensaje: 'HOLA', nivel: 5 }
	mock({ [`GET ${base}`]: () => ({ body: { ...v2, vars } }) })
	renderApp(page)

	await userEvent.click(await screen.findByRole('button', { name: /^Mensaje:/ }))
	const mensaje = screen.getByRole('textbox', { name: 'Mensaje' })
	await userEvent.clear(mensaje)
	await userEvent.type(mensaje, 'a medias')
	vars = { mensaje: 'OTRO', nivel: 9 }
	FakeSource.last.emit('snapshot', { displays: [live({ id: 'd1' })] })
	FakeSource.last.emit('vars', { displayId: 'd1', keys: ['mensaje', 'nivel'] })

	// el que no tocaste sigue al valor nuevo; el que escribes, no
	await waitFor(() => expect(word('Nivel')).toHaveTextContent('9'))
	expect(mensaje).toHaveValue('a medias')
})

test('pulsación simulada: llega a la pantalla conectada y a la vista previa', async () => {
	const fetch = mock({ [`POST ${base}/buttons`]: () => ok })
	renderApp(page)

	await userEvent.click(await screen.findByRole('button', { name: 'Pulsación larga' }))
	expect(sent(fetch, `POST ${base}/buttons`)).toEqual({ button: 0, press: 'long' })
	await userEvent.click(screen.getByRole('button', { name: 'Pulsación corta' }))
	await waitFor(() => expect(lastSent(fetch, `POST ${base}/buttons`)).toEqual({ button: 0, press: 'short' }))
	// la vista previa corrió btn0.short y la plantilla mandó «pulsado»
	expect(await screen.findByText('Mandó «pulsado»')).toBeInTheDocument()
	expect(screen.getByText('Corta: Manda «pulsado»')).toBeInTheDocument()
})

test('desconectada: avisa y la pulsación solo se prueba en la vista previa', async () => {
	const fetch = mock({ [`GET ${base}`]: () => ({ body: { ...v2, online: false } }) })
	renderApp(page)

	await userEvent.click(await screen.findByRole('button', { name: 'Pulsación corta' }))
	expect(await screen.findByText('Mandó «pulsado»')).toBeInTheDocument()
	expect(screen.getByText(/no está conectada: puedes probar la pulsación aquí/)).toBeInTheDocument()
	expect(called(fetch, `POST ${base}/buttons`)).toBe(false)
})

test('si la placa no sabe pulsar (firmware viejo) lo dice con palabras', async () => {
	mock({
		[`POST ${base}/buttons`]: () => ({ status: 422, body: { error: 'unsupported_by_device' } }),
	})
	renderApp(page)

	await userEvent.click(await screen.findByRole('button', { name: 'Pulsación corta' }))
	expect(await screen.findByRole('alert')).toHaveTextContent('necesita el firmware 2.4')
})

test('Plantilla: instrucciones en Markdown, cambio de plantilla con los datos que se quitan e imágenes sin usar', async () => {
	const assets = [
		{ id: 'logo', hash: 'h', w: 8, h: 8, n: 1, fmt: 'idx', bytes: 64, usedByActive: true },
		{ id: 'viejo', hash: 'h2', w: 8, h: 8, n: 1, fmt: 'idx', bytes: 64, usedByActive: false },
	]
	let instructions = '# Cómo se usa\n\n- Manda **mensaje**'
	const fetch = mock({
		[`GET ${base}`]: () => ({ body: { ...v2, assets } }),
		[`GET ${base}/templates/inicio/docs`]: () => ({ body: { templateId: 'inicio', instructions, updatedAt: null } }),
		[`PUT ${base}/templates/inicio/docs`]: (init) => {
			instructions = JSON.parse(String(init?.body)).instructions
			return { body: { templateId: 'inicio', instructions, updatedAt: new Date().toISOString() } }
		},
		[`GET ${base}/templates/noche`]: () => ({ body: { id: 'noche', vars: { nivel: 1 }, layers: [] } }),
		[`PATCH ${base}`]: () => ({ body: {} }),
		'GET /api/v1/library': () => ({ body: [] }),
		[`DELETE ${base}/assets?unused=true`]: () => ({ body: { deleted: ['viejo'] } }),
	})
	renderApp(`${page}/escena`)

	// la descripción corta y las instrucciones, ya renderizadas
	expect(await screen.findByRole('heading', { name: 'inicio' })).toBeInTheDocument()
	expect(await screen.findByText('Cómo se usa')).toBeInTheDocument()
	expect(screen.getByText('mensaje').tagName).toBe('STRONG')
	expect(screen.getByText(/no ocupa memoria en la pantalla/)).toBeInTheDocument()

	await userEvent.click(screen.getByRole('button', { name: 'Editar instrucciones' }))
	const box = screen.getByLabelText('Instrucciones (Markdown)')
	await userEvent.clear(box)
	await userEvent.type(box, 'Solo `nivel`')
	await userEvent.click(screen.getByRole('button', { name: 'Guardar instrucciones' }))
	await screen.findByText('Instrucciones guardadas.')
	expect(sent(fetch, `PUT ${base}/templates/inicio/docs`)).toEqual({ instructions: 'Solo `nivel`' })

	// cambiar de plantilla: se prueba en grande y la bandeja dice qué reemplaza y qué datos se quitan, antes de hacerlo
	await userEvent.click(screen.getByRole('button', { name: /^noche/ }))
	const tray = await screen.findByRole('group', { name: 'Reemplaza inicio.' })
	expect(tray).toHaveTextContent('Se quitarán estos datos')
	expect(tray).toHaveTextContent('mensaje')
	expect(called(fetch, `PATCH ${base}`)).toBe(false)
	await userEvent.click(within(tray).getByRole('button', { name: 'Poner noche' }))
	await waitFor(() => expect(sent(fetch, `PATCH ${base}`)).toEqual({ activeTemplateId: 'noche' }))
	expect(await screen.findByText('Ya está puesta: noche')).toBeInTheDocument()

	// al ponerla se vuelve a «Ahora»; las imágenes siguen en «Plantillas»
	await userEvent.click(screen.getByRole('link', { name: 'Plantillas' }))
	await screen.findByRole('heading', { name: 'inicio' })

	// imágenes: la que no usa la activa está marcada y se limpia con confirmación
	expect(screen.getByText('En uso')).toBeInTheDocument()
	await userEvent.click(screen.getByRole('button', { name: 'Limpiar sin usar' }))
	expect(screen.getByText(/Las que usa otra plantilla de esta pantalla se quedan/)).toBeInTheDocument()
	await userEvent.click(screen.getByRole('button', { name: 'Sí, borrar' }))
	expect(await screen.findByText('Borradas: viejo.')).toBeInTheDocument()
})

test('subir una imagen la manda sin convertir a JSON y varias no pisan sus nombres', async () => {
	const fetch = mock({
		[`PUT ${base}/assets/logo`]: () => ({ body: {} }),
		[`PUT ${base}/assets/mi-foto`]: () => ({ body: {} }),
		[`PUT ${base}/assets/mi-foto-2`]: () => ({ body: {} }),
	})
	renderApp(`${page}/escena`)

	const file = (name: string) => new File(['x'], name, { type: 'image/png' })
	await userEvent.type(await screen.findByLabelText(/^Nombre \(opcional/), 'logo')
	await userEvent.upload(screen.getByLabelText(/^Archivos PNG o JPEG/), file('logo.png'))
	// jsdom no valida el `required` de un input file con ficheros simulados: se envía el formulario directamente
	fireEvent.submit(screen.getByRole('form', { name: 'Subir imagen' }))
	await waitFor(() =>
		expect(fetch).toHaveBeenCalledWith(
			`${base}/assets/logo`,
			expect.objectContaining({ method: 'PUT', headers: { 'content-type': 'image/png' } }),
		),
	)

	await userEvent.clear(screen.getByLabelText(/^Nombre \(opcional/))
	await userEvent.upload(screen.getByLabelText(/^Archivos PNG o JPEG/), [file('Mi Foto.png'), file('mi foto.png')])
	fireEvent.submit(screen.getByRole('form', { name: 'Subir imagen' }))
	expect(await screen.findByText('Subidas: mi-foto, mi-foto-2.')).toBeInTheDocument()
})

const hook = {
	id: 'a1',
	on: 'pulsado',
	name: 'Avisar a mi servidor',
	enabled: true,
	method: 'POST',
	url: 'https://ejemplo.com/aviso',
	auth: { type: 'bearer', hasSecret: true },
}

test('Acciones: el secreto guardado no se rellena de vuelta; solo se manda si lo cambias', async () => {
	const fetch = mock({
		[`GET ${base}/actions`]: () => ({ body: [hook] }),
		[`PUT ${base}/actions`]: (init) => ({
			body: JSON.parse(String(init?.body)).map((a: object) => ({
				...hook,
				...a,
				auth: { type: 'bearer', hasSecret: true },
			})),
		}),
	})
	renderApp(`${page}/acciones`)

	expect((await screen.findAllByText('Avisar a mi servidor'))[0]).toBeInTheDocument()
	expect(screen.getByText(/La pantalla manda «pulsado» → POST ejemplo.com/)).toBeInTheDocument()
	await userEvent.click(screen.getByRole('button', { name: /^Editar/ }))
	expect(screen.getByText('Guardado ✓')).toBeInTheDocument()
	expect(screen.queryByLabelText(/^Clave secreta/)).not.toBeInTheDocument()

	// cambiar otra cosa y guardar: sin `secret` en el cuerpo (el servidor conserva el anterior)
	await userEvent.clear(screen.getByLabelText('Nombre'))
	await userEvent.type(screen.getByLabelText('Nombre'), 'Mi aviso')
	await userEvent.click(screen.getByRole('button', { name: 'Guardar acciones' }))
	await screen.findByText('Acciones guardadas.')
	const [first] = sent(fetch, `PUT ${base}/actions`)
	expect(first).toMatchObject({ id: 'a1', name: 'Mi aviso', on: 'pulsado', method: 'POST', auth: { type: 'bearer' } })
	expect(first.auth).not.toHaveProperty('secret')

	// cambiar la clave: ahora sí viaja
	await userEvent.click(screen.getByRole('button', { name: /^Editar/ }))
	await userEvent.click(screen.getByRole('button', { name: 'cambiar' }))
	await userEvent.type(screen.getByLabelText(/^Clave secreta/), 'nueva-clave')
	await userEvent.click(screen.getByRole('button', { name: 'Guardar acciones' }))
	await waitFor(() => expect(fetch.mock.calls.filter(([, i]) => i?.method === 'PUT')).toHaveLength(2))
	expect(JSON.parse(String(fetch.mock.calls.filter(([, i]) => i?.method === 'PUT')[1]![1]!.body))[0].auth).toEqual({
		type: 'bearer',
		secret: 'nueva-clave',
	})
})

test('Acciones: nueva acción con evento de la plantilla, probar con resultado legible y registro en vivo', async () => {
	let deliveries: object[] = []
	const fetch = mock({
		[`GET ${base}/actions`]: () => ({ body: [hook] }),
		[`GET ${base}/actions/deliveries`]: () => ({ body: deliveries }),
		[`POST ${base}/actions/a1/test`]: () => ({
			body: { actionId: 'a1', event: 'pulsado', ok: false, ms: 120, error: 'Tiempo agotado (5 s)', test: true },
		}),
	})
	renderApp(`${page}/acciones`)

	expect(await screen.findByText('Todavía no se ha enviado nada.')).toBeInTheDocument()
	await screen.findAllByText('Avisar a mi servidor')
	await userEvent.click(screen.getByRole('button', { name: 'Probar Avisar a mi servidor' }))
	expect(await screen.findByText('La prueba no funcionó: Tiempo agotado (5 s).')).toBeInTheDocument()
	expect(sent(fetch, `POST ${base}/actions/a1/test`)).toEqual({})

	// añadir: el evento sale del desplegable (lo que manda la plantilla) y las alertas de sistema están
	await userEvent.click(screen.getByRole('button', { name: 'Añadir acción' }))
	const when = await screen.findByLabelText('Cuándo')
	expect(within(when).getByRole('option', { name: 'La pantalla manda «pulsado»' })).toBeInTheDocument()
	expect(within(when).getByRole('option', { name: 'Señal WiFi débil' })).toBeInTheDocument()
	expect(within(when).getByRole('option', { name: 'Cualquier aviso' })).toBeInTheDocument()

	// una entrega que llega por el flujo en vivo se ve sin recargar
	FakeSource.last.emit('snapshot', { displays: [live({ id: 'd1' })] })
	deliveries = [{ actionId: 'a1', event: 'pulsado', ok: true, ms: 80, at: new Date().toISOString() }]
	FakeSource.last.emit('delivery', { displayId: 'd1', actionId: 'a1', ok: true, ms: 80, at: new Date().toISOString() })
	const list = await screen.findByRole('list', { name: 'Últimos envíos' })
	expect(await within(list).findByText('Enviado')).toBeInTheDocument()
})

test('Actividad: historial con filtros y avisos, alertas y conexión en vivo', async () => {
	const at = new Date().toISOString()
	// el servidor guarda lo que va llegando, así que una recarga del historial lo trae
	const rows: object[] = [
		{ kind: 'alert', ts: at, id: 3, code: 'low_signal', level: 'warn', msg: 'WiFi débil (-84 dBm)', data: {} },
		{ kind: 'event', ts: new Date(Date.now() - 60_000).toISOString(), id: 2, name: 'pulsado', data: { n: 3 } },
	]
	const fetch = mock({
		[`GET ${base}/events?kind=all&limit=100`]: () => ({ body: rows }),
		[`GET ${base}/events?kind=alert&limit=100`]: () => ({
			body: rows.filter((r) => (r as { kind: string }).kind === 'alert'),
		}),
	})
	renderApp(`${page}/actividad`)

	expect(await screen.findByText('Señal WiFi débil')).toBeInTheDocument()
	expect(screen.getByText('WiFi débil (-84 dBm)')).toBeInTheDocument()
	expect(screen.getByText('Atención')).toBeInTheDocument()
	expect(screen.getByText('Evento «pulsado»')).toBeInTheDocument()

	// en vivo: una alerta, un evento y la desconexión de la placa
	FakeSource.last.emit('snapshot', { displays: [live({ id: 'd1' })] })
	const now = () => new Date().toISOString()
	rows.unshift({ kind: 'alert', ts: now(), id: 4, code: 'low_memory', level: 'error', msg: 'Poca RAM', data: {} })
	FakeSource.last.emit('alert', { displayId: 'd1', code: 'low_memory', level: 'error', msg: 'Poca RAM', at: now() })
	expect(await screen.findByText('Memoria baja en la pantalla')).toBeInTheDocument()
	expect(screen.getByText('Problema')).toBeInTheDocument()
	rows.unshift({ kind: 'event', ts: now(), id: 9, name: 'timbre', data: {} })
	FakeSource.last.emit('event', { displayId: 'd1', name: 'timbre', data: {}, at: now(), id: 9 })
	expect(await screen.findByText('Evento «timbre»')).toBeInTheDocument()
	FakeSource.last.emit('presence', { displayId: 'd1', online: false, at: new Date().toISOString(), reason: 'timeout' })
	expect(await screen.findByText('La pantalla se desconectó')).toBeInTheDocument()

	// solo alertas: se pide al servidor y los eventos y la conexión se esconden
	await userEvent.click(screen.getByRole('radio', { name: 'Alertas' }))
	await waitFor(() => expect(called(fetch, `GET ${base}/events?kind=alert&limit=100`)).toBe(true))
	expect(screen.queryByText('Evento «timbre»')).not.toBeInTheDocument()
	expect(screen.queryByText('La pantalla se desconectó')).not.toBeInTheDocument()
	expect(screen.getByText('Memoria baja en la pantalla')).toBeInTheDocument()
})

test('Ajustes: restablecer pide confirmación y borrar y desvincular, escribir el nombre', async () => {
	const fetch = mock({
		[`POST ${base}/reset`]: () => ok,
		[`DELETE ${base}`]: () => ({ status: 204 }),
		'GET /api/v1/displays': () => ({ body: [] }),
	})
	renderApp(`${page}/ajustes`)

	// el brillo se toca en la frase; avisa de que una plantilla puede fijar el suyo
	await userEvent.click(await screen.findByRole('button', { name: /^Brillo: / }))
	expect(screen.getByText(/Una plantilla puede fijar el suyo/)).toBeInTheDocument()
	expect(screen.getByRole('slider', { name: 'Brillo base' })).toHaveAttribute('max', '50')
	await userEvent.click(screen.getByRole('button', { name: 'Listo' }))

	await userEvent.click(screen.getByRole('button', { name: 'Restablecer la pantalla' }))
	expect(screen.getByRole('alert')).toHaveTextContent('Perderá el WiFi')
	expect(called(fetch, `POST ${base}/reset`)).toBe(false)
	await userEvent.click(screen.getByRole('button', { name: 'Sí, restablecer' }))
	await waitFor(() => expect(sent(fetch, `POST ${base}/reset`)).toEqual({ mode: 'soft' }))

	// no existe el formateo duro en el panel
	expect(screen.queryByText(/hard|de fábrica/i)).not.toBeInTheDocument()

	await userEvent.click(screen.getByRole('button', { name: 'Borrar y desvincular esta pantalla' }))
	const confirm = screen.getByRole('button', { name: 'Sí, borrar y desvincular' })
	expect(confirm).toBeDisabled()
	await userEvent.type(screen.getByLabelText('Escribe «Meta» para confirmar'), 'Meta')
	expect(confirm).toBeEnabled()
	await userEvent.click(confirm)
	await waitFor(() => expect(called(fetch, `DELETE ${base}`)).toBe(true))
})

test('las rutas de antes llevan a su sitio y las 1.x conservan su propia vista', async () => {
	mock()
	renderApp(`${page}/control`)
	expect(await screen.findByRole('heading', { name: 'Datos en vivo' })).toBeInTheDocument()
})

test('Automatizar: el token es solo de esta pantalla, se ve una vez y no va en las instrucciones para la IA', async () => {
	const token = 'atk_' + 'x'.repeat(40)
	const fetch = mock({
		'GET /api/v1/tokens': () => ({ body: [] }),
		'POST /api/v1/tokens': () => ({
			status: 201,
			body: {
				id: crypto.randomUUID(),
				name: 'Automatizar · Meta',
				scopes: ['display:vars', 'display:events'],
				displayIds: ['d1'],
				createdAt: new Date().toISOString(),
				lastUsedAt: null,
				token,
			},
		}),
	})
	renderApp(`${page}/automatizar`)

	await userEvent.click(await screen.findByRole('button', { name: 'Crear token' }))
	expect(sent(fetch, 'POST /api/v1/tokens')).toMatchObject({
		scopes: ['display:vars', 'display:events'],
		displayIds: ['d1'],
	})
	expect(await screen.findByText('Tu token. Se ve solo esta vez.')).toBeInTheDocument()
	expect(screen.queryByRole('button', { name: 'Crear token' })).not.toBeInTheDocument()
	// el curl lo lleva (para probar); lo que se le pega a otra IA, no
	expect(screen.getAllByText(token, { exact: false }).length).toBeGreaterThan(0)
	const ai = screen.getByText(/ATEKOS_TOKEN/, { selector: 'code' })
	expect(ai.textContent).not.toContain(token)
})

test('Compartir: las personas y los enlaces de esta pantalla, en una pestaña', async () => {
	mock({
		'GET /api/v1/links': () => ({
			body: [
				{
					id: crypto.randomUUID(),
					name: 'Casa y oficina',
					kind: 'latido',
					event: 'latido',
					owner: 'ana',
					isOwner: true,
					paused: false,
					displays: [{ id: 'd1', name: 'Meta', owner: 'ana', mine: true }],
				},
			],
		}),
	})
	renderApp(`${page}/compartir`)

	expect(await screen.findByRole('heading', { name: 'Personas' })).toBeInTheDocument()
	expect(await screen.findByText('Casa y oficina')).toBeInTheDocument()
	expect(screen.getByRole('link', { name: /Ver todos/ })).toHaveAttribute('href', '/enlaces')
})

test('lo que cuelga de «Ajustes» deja marcada su palabra y lleva de vuelta', async () => {
	mock()
	renderApp(`${page}/actividad`)

	const back = await screen.findByRole('link', { name: '← Ajustes' })
	expect(back).toHaveAttribute('href', `${page}/ajustes`)
	const bar = screen.getByRole('navigation', { name: 'Esta pantalla' })
	expect(within(bar).getByRole('link', { name: 'Ajustes' })).toHaveAttribute('aria-current', 'page')
})

test('las direcciones de antes llevan a su pestaña nueva', async () => {
	mock({ 'GET /api/v1/links': () => ({ body: [] }) })
	renderApp(`${page}/personas`)
	expect(await screen.findByRole('heading', { name: 'Personas' })).toBeInTheDocument()
})

test('Ajustes: el nombre se cambia en la frase', async () => {
	const fetch = mock({ [`PATCH ${base}`]: () => ({ body: {} }) })
	renderApp(`${page}/ajustes`)
	const name = await screen.findByRole('textbox', { name: 'Nombre' })
	await userEvent.clear(name)
	await userEvent.type(name, 'Vitrina{Enter}')
	await waitFor(() => expect(sent(fetch, `PATCH ${base}`)).toEqual({ name: 'Vitrina' }))
})
