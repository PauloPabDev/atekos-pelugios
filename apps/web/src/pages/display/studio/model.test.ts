import { expect, test } from 'vitest'
import { validateTemplate, type TemplateV2 } from '@atekos/shared/v2'
import capas from '../../../examples-v2/capas.json'
import flappy from '../../../examples-v2/flappy.json'
import {
	BLANK,
	addElement,
	addLayer,
	boundsOf,
	deleteLayer,
	hitTest,
	itemsOf,
	layerOffset,
	layerOrder,
	moveLayer,
	paint,
	renameLayer,
	shapeElement,
	translate,
} from './model'

const t = capas as unknown as TemplateV2
const ids = (x: TemplateV2) => layerOrder(x).map((l) => l.id)
const valid = (x: TemplateV2) => expect(validateTemplate(x)).toMatchObject({ ok: true })

test('las capas se ordenan, renombran y borran sin romper las reglas que las nombran', () => {
	expect(ids(t)).toEqual(['sol', 'corazon', 'arbol', 'pie'])
	// «pie» tenía z: 10; al moverla abajo manda el arreglo
	const moved = moveLayer(t, 'pie', 0)
	expect(ids(moved)).toEqual(['pie', 'sol', 'corazon', 'arbol'])
	expect(moved.layers[0]).not.toHaveProperty('z')

	const renamed = renameLayer(t, 'sol', 'luna')!
	expect(renamed.rules![0]!.do[0]).toEqual({ cycle: ['luna', 'corazon', 'arbol'] })
	valid(renamed)
	expect(renameLayer(t, 'sol', 'pie')).toBeNull()
	expect(renameLayer(t, 'sol', 'Con Espacios')).toBeNull()

	const two = deleteLayer(t, 'sol')
	expect(two.rules![0]!.do).toEqual([{ cycle: ['corazon', 'arbol'] }])
	// un cycle con una sola capa no vale: se quita
	expect(deleteLayer(two, 'arbol').rules![0]!.do).toEqual([])
	valid(deleteLayer(two, 'arbol'))

	// la nueva queda arriba aunque haya una con z alto
	expect(ids(addLayer(t).t).at(-1)).toBe('capa1')
	expect(t.layers).toHaveLength(4) // las operaciones no tocan el original
})

test('mover deja quietos los ejes que son expresiones', () => {
	expect(translate({ type: 'rect', x: 1, y: '=y' }, 2, 3)).toEqual({
		el: { type: 'rect', x: 3, y: '=y' },
		skipped: ['y'],
	})
	expect(translate({ type: 'line', x1: 0, y1: 0, x2: 4, y2: 4 }, 1, 1).el).toMatchObject({ x1: 1, y1: 1, x2: 5, y2: 5 })
	expect(translate({ type: 'pixels', pts: [[1, 1]] }, 1, 0).el.pts).toEqual([[2, 1]])
	expect(layerOffset(flappy as unknown as TemplateV2, 'pajaro')).toEqual([40, 150])
})

test('el lápiz crea un sprite, lo agranda hacia cualquier lado y el borrador lo vacía', () => {
	let r = paint(BLANK, 'capa1', null, 9, 9, '#ff0000', 4)
	expect(itemsOf(r.t, 'capa1')[0]).toEqual({
		type: 'sprite',
		x: 8,
		y: 8,
		scale: 4,
		rows: ['#'],
		pal: { '#': '#ff0000' },
	})
	// a la izquierda y arriba: la esquina se mueve y lo pintado no
	r = paint(r.t, 'capa1', r.index, 0, 4, '#00ff00', 4)
	expect(itemsOf(r.t, 'capa1')[0]).toMatchObject({ x: 0, y: 4, rows: ['a..', '..#'], pal: { a: '#00ff00' } })
	valid(r.t)
	r = paint(r.t, 'capa1', r.index, 9, 9, null)
	expect(itemsOf(r.t, 'capa1')[0]!.rows).toEqual(['a..', '...'])
	// más allá de 64 columnas empieza otro
	expect(paint(r.t, 'capa1', r.index, 300, 5, '#ffffff', 4).index).toBe(1)
})

test('el motor dice qué hay bajo el ratón y qué caja ocupa', () => {
	const rect = addElement(BLANK, 'capa1', shapeElement('rect', { x: 20, y: 30 }, { x: 29, y: 39 }, '#ffffff', true))
	const both = addElement(rect.t, 'capa1', shapeElement('circle', { x: 25, y: 35 }, { x: 28, y: 35 }, '#ff0000', true))
	expect(hitTest(both.t, 25, 35)).toEqual({ layer: 'capa1', index: 1 })
	expect(hitTest(both.t, 20, 30)).toEqual({ layer: 'capa1', index: 0 })
	expect(hitTest(both.t, 100, 100)).toBeNull()
	expect(boundsOf(both.t, 'capa1', 0)).toEqual({ x: 20, y: 30, w: 10, h: 10 })
})
