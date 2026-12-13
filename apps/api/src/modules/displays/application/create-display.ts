import type { DisplayTemplate } from '@atekos/shared'
import type { TemplateV2 } from '@atekos/shared/v2'
import { Conflict, Forbidden } from '../../../shared/errors'
import { canCreate, type Actor } from '../../devices/domain/policy'
import { toDisplay, type DisplayDeps } from './access'

// Plantilla inicial (DISENO §2): el dispositivo dibuja algo desde el primer hello.
export const initialTemplate = (name: string): DisplayTemplate => ({
	id: 'inicio',
	version: 1,
	background: '#090D18',
	elements: [
		{ type: 'text', x: 10, y: 14, size: 2, color: '#FFFFFF', value: name },
		{ type: 'text', x: 10, y: 60, size: 1, color: '#B2B9D2', bind: 'mensaje' },
	],
	actions: [],
})

// La de MDP2. El nombre va como texto literal: las llaves se doblan para que no sean huecos `{expr}`.
export const initialTemplateV2 = (name: string): TemplateV2 => ({
	id: 'inicio',
	screen: { rot: 90, bg: '#090D18' }, // la placa va en una base, en horizontal (320×172)
	vars: { mensaje: '' },
	layers: [
		{
			id: 'base',
			items: [
				{
					type: 'text',
					x: 8,
					y: 14,
					size: 24,
					w: 304,
					wrap: true,
					lines: 3,
					text: name.replace(/[{}]/g, '$&$&'),
				},
				{ type: 'text', x: 8, y: 108, size: 16, color: '#B2B9D2', w: 304, wrap: true, lines: 3, text: '{mensaje}' },
			],
		},
	],
})

export const MAX_DISPLAYS_PER_USER = 20

export class CreateDisplay {
	constructor(private readonly deps: Pick<DisplayDeps, 'repo'>) {}

	// La REST solo llega con sesión; el MCP, con un token OAuth con displays:write (canCreate).
	// `deviceId` ya viene normalizado por DisplayHardwareId; el unique global da el 409.
	// Las pantallas nuevas nacen en MetaDisplay 2; `protocol: 1` para una placa con firmware 1.x.
	async execute(actor: Actor, input: { deviceId: string; name: string; protocol?: 1 | 2 | undefined }) {
		if (actor.kind === 'anonymous' || !canCreate(actor, 'displays:write')) throw Forbidden()
		const protocol = input.protocol ?? 2
		const d = await this.deps.repo.create(
			{ ownerId: actor.userId, hardwareId: input.deviceId, name: input.name, protocol },
			protocol === 2 ? initialTemplateV2(input.name) : initialTemplate(input.name),
			// shortcut: la cuota solo frena altas 2.x (1.x nunca tuvo tope); ampliarla si 1.x se abusa
			protocol === 2 ? { maxPerOwner: MAX_DISPLAYS_PER_USER } : {},
		)
		if (!d) throw Conflict('Ya existe una pantalla con ese id')
		return toDisplay(d, false) // sin token todavía, ningún dispositivo ha podido conectarse
	}
}
