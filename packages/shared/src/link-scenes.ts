// Escenas listas para cada tipo de enlace (docs/compartir-pantallas/ENLACES.md). Pantalla en horizontal (rot 90,
// 320×172). El botón 0 manda; lo que llega por el enlace se muestra. Validadas en test/link-scenes.test.ts.
import type { LinkKind } from './sharing'
import type { TemplateV2 } from './v2'

const BG = { type: 'rect', x: 0, y: 0, w: 320, h: 172, fill: '#14141F' } as const

export const LINK_SCENES: Record<LinkKind, TemplateV2> = {
	mensaje: {
		id: 'enlace-mensaje',
		screen: { rot: 90 },
		vars: { texto: 'Sin mensajes', de: '', nuevo: false },
		layers: [
			{
				id: 'base',
				items: [
					BG,
					{ type: 'text', x: 16, y: 12, text: '{de}', size: 16, color: '#9AA0C3' },
					{ type: 'text', x: 16, y: 40, w: 288, wrap: true, lines: 4, text: '{texto}', size: 24 },
				],
			},
			{ id: 'aviso', show: '=nuevo', items: [{ type: 'circle', x: 300, y: 20, r: 8, fill: '#FF5C8A' }] },
		],
		rules: [
			{
				on: 'event',
				name: 'mensaje',
				do: [{ set: { nuevo: true } }, { after: 15000, id: 'visto', do: [{ set: { nuevo: false } }] }],
			},
			{ on: 'btn0.short', do: [{ send: 'mensaje', data: { texto: 'Pienso en ti' } }] },
		],
	},
	latido: {
		id: 'enlace-latido',
		screen: { rot: 90 },
		vars: { de: '', late: false },
		layers: [
			{ id: 'base', items: [BG, { type: 'text', x: 160, y: 146, text: '{de}', size: 16, align: 'center' }] },
			{
				id: 'corazon',
				show: '=late',
				items: [
					{ type: 'circle', x: 140, y: 66, r: 24, fill: '#FF3B6B' },
					{ type: 'circle', x: 180, y: 66, r: 24, fill: '#FF3B6B' },
					{
						type: 'poly',
						pts: [
							[118, 78],
							[202, 78],
							[160, 126],
						],
						fill: '#FF3B6B',
					},
				],
			},
		],
		rules: [
			{
				on: 'event',
				name: 'latido',
				do: [{ set: { late: true } }, { after: 3000, id: 'fin', do: [{ set: { late: false } }] }],
			},
			{ on: 'btn0.short', do: [{ send: 'latido' }] },
		],
	},
	pelota: {
		id: 'enlace-pelota',
		screen: { rot: 90 },
		vars: { de: '', tengo: false },
		layers: [
			{
				id: 'base',
				items: [BG, { type: 'text', x: 160, y: 146, text: 'Botón: devolver la pelota', size: 16, align: 'center' }],
			},
			{ id: 'pelota', show: '=tengo', items: [{ type: 'circle', x: 160, y: 70, r: 30, fill: '#FFD23F' }] },
		],
		rules: [
			{ on: 'event', name: 'pelota', do: [{ set: { tengo: true } }] },
			{ on: 'btn0.short', if: '=tengo', do: [{ set: { tengo: false } }, { send: 'pelota' }] },
		],
	},
	chat: {
		id: 'enlace-chat',
		screen: { rot: 90 },
		vars: { chat1: '', chat2: '', chat3: '', chat4: '', de: '' },
		layers: [
			{
				id: 'base',
				items: [
					BG,
					{ type: 'text', x: 10, y: 10, w: 300, text: '{chat1}', size: 16, color: '#9AA0C3' },
					{ type: 'text', x: 10, y: 50, w: 300, text: '{chat2}', size: 16, color: '#9AA0C3' },
					{ type: 'text', x: 10, y: 90, w: 300, text: '{chat3}', size: 16 },
					{ type: 'text', x: 10, y: 130, w: 300, text: '{chat4}', size: 20 },
				],
			},
		],
		rules: [{ on: 'btn0.short', do: [{ send: 'chat', data: { texto: 'Visto' } }] }],
	},
	sincronizar: {
		id: 'enlace-sincronizar',
		screen: { rot: 90 },
		vars: { pagina: 1, de: '' },
		layers: [
			{
				id: 'base',
				items: [
					BG,
					{ type: 'text', x: 160, y: 40, text: '{pagina}', size: 64, align: 'center' },
					{ type: 'text', x: 160, y: 146, text: '{de}', size: 16, align: 'center', color: '#9AA0C3' },
				],
			},
		],
		// la que llega por el enlace ya trae `pagina` en v: no se reenvía, así no hay bucle
		rules: [{ on: 'btn0.short', do: [{ inc: 'pagina' }, { send: 'sync', data: { pagina: '=pagina' } }] }],
	},
}
