import { expect, test } from 'vitest'
import { createEngine, type TemplateV2 } from '@atekos/shared/v2'
import capas from '../../../examples-v2/capas.json'
import flappy from '../../../examples-v2/flappy.json'
import { capabilities, currentValue, formFields, mirrorTemplate, parseInput } from './control'

const game = flappy as unknown as TemplateV2

test('el formulario sale de ui.inputs o, si no hay, de las variables y listas', () => {
	expect(formFields(game)).toEqual([
		expect.objectContaining({ name: 'vel', label: 'Velocidad', type: 'number', max: 8 }),
	])
	const plain = formFields({ ...game, ui: undefined })
	expect(plain.map((f) => [f.name, f.type])).toContainEqual(['tx', 'numbers'])
	expect(plain.map((f) => [f.name, f.type])).toContainEqual(['estado', 'number'])
	const [vel] = formFields(game)
	expect(parseInput(vel!, '2,5')).toEqual({ value: 2.5 })
	expect(parseInput(vel!, '9')).toHaveProperty('error')
	expect(
		parseInput(
			plain.find((f) => f.name === 'tx')!,
			'1, 2, 3',
		),
	).toEqual({ value: [1, 2, 3] })
	expect(currentValue(game, { vel: 6 }, 'vel')).toBe(6)
	expect(currentValue(game, {}, 'th')).toEqual([80, 120, 60])
})

test('deduce lo que la pantalla recibe y manda', () => {
	expect(capabilities(game)).toMatchObject({
		events: ['reiniciar'],
		lists: ['tx', 'th', 'ok'],
		buttons: [{ on: 'btn0.down', label: 'Saltar / reintentar' }],
	})
})

test('la réplica respeta el orden de capas y las variables que informa la placa', () => {
	const t = capas as unknown as TemplateV2
	const device = createEngine(t)
	device.button(0, 'down')
	device.button(0, 'up')
	const mirror = createEngine(mirrorTemplate(t, device.state().z))
	expect(mirror.order()).toEqual(device.order())
	expect(mirror.order()).not.toEqual(createEngine(t).order())
	expect(mirror.render().pixels).toEqual(device.render().pixels)

	// sin reglas propias: un «frame» no cambia lo que informó la placa
	const still = createEngine(mirrorTemplate(game, {}))
	still.setVars('replace', { estado: 1, y: 40 })
	still.advance(500)
	expect(still.vars().y).toBe(40)
})
