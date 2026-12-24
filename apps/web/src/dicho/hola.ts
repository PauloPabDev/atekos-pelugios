// La plantilla de prueba: escribe algo y míralo aparecer. Va con la web porque el servidor no trae ninguna.
import type { TemplateV2 } from '@atekos/shared/v2'

export const HOLA: TemplateV2 = {
	id: 'hola-mundo',
	screen: { rot: 90 },
	vars: { texto: 'Hola, mundo', color: '#6be6b8' },
	layers: [
		{
			id: 'base',
			items: [
				{ type: 'rect', x: 0, y: 0, w: 320, h: 172, fill: '#0d1b2a' },
				{ type: 'text', x: 160, y: 64, text: '{texto}', size: 40, align: 'center', color: '=color' },
				{ type: 'rect', x: 60, y: 128, w: 200, h: 6, fill: '=color' },
			],
		},
	],
	ui: {
		title: 'Hola, mundo',
		desc: 'La de prueba. Escribe algo y míralo aparecer.',
		frase: 'Dice {texto} en {color}.',
		inputs: { texto: { type: 'text', label: 'Mensaje' }, color: { type: 'color', label: 'Color' } },
	},
}
