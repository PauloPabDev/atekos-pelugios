import type { Display, DisplayDetail, DisplayValues } from '@atekos/shared'
import type { TemplateV2 } from '@atekos/shared/v2'
import { Conflict, NotFound } from '../../../shared/errors'
import type { Actor } from '../../devices/domain/policy'
import { canAdminDisplay } from '../domain/policy'
import type { DisplayEventLog, DisplayOutbox, DisplayPresence, DisplayRecord, DisplayRepository } from '../domain/ports'

export type DisplayDeps = {
	repo: DisplayRepository
	presence: DisplayPresence
	outbox: DisplayOutbox
	eventLog: DisplayEventLog
	maxMessageBytes: number // DISPLAY_MAX_TEMPLATE_BYTES
}

// `protocol` solo aparece en las 2.x: las respuestas 1.x quedan exactamente como estaban.
export const toDisplay = (d: DisplayRecord, online: boolean): Display & { protocol?: 2 } => ({
	id: d.id,
	deviceId: d.hardwareId,
	name: d.name,
	...(d.protocol === 2 && { protocol: d.protocol }),
	activeTemplateId: d.activeTemplateId,
	online,
	lastSeenAt: d.lastSeenAt,
	createdAt: d.createdAt,
	updatedAt: d.updatedAt,
})

// Display + plantilla activa + lista de plantillas + valores: lo que devuelven GET /:deviceId y los PUT de plantillas.
export async function toDetail(deps: Pick<DisplayDeps, 'repo' | 'presence'>, d: DisplayRecord): Promise<DisplayDetail> {
	const [templates, online] = await Promise.all([deps.repo.listTemplates(d.id), deps.presence.isOnline(d.id)])
	return {
		...toDisplay(d, online),
		template: templates.find((t) => t.id === d.activeTemplateId)!,
		templates: templates.map(({ id, version }) => ({ id, version })),
		values: d.values as DisplayValues, // findV1: en 1.x no hay listas
		info: d.info as DisplayDetail['info'], // findV1: es la ficha de una placa 1.x
	}
}

// Ajena, inexistente o sin permiso de administración → 404, para no revelar que existe (DISENO §3).
export async function findAdmin(repo: DisplayRepository, actor: Actor, hardwareId: string) {
	const d = await repo.findByHardwareId(hardwareId)
	if (!d || !canAdminDisplay(actor, d)) throw NotFound('Pantalla')
	return d
}

// Las rutas y herramientas 1.x no valen para una pantalla 2.x (ni al revés): error claro y nada se toca.
async function findProtocol(repo: DisplayRepository, actor: Actor, hardwareId: string, protocol: 1 | 2) {
	const d = await findAdmin(repo, actor, hardwareId)
	if (d.protocol !== protocol)
		throw Conflict(
			`La pantalla usa MetaDisplay ${d.protocol}: esta operación es solo de MetaDisplay ${protocol}`,
			'protocol_mismatch',
		)
	return d
}
export const findV1 = (repo: DisplayRepository, actor: Actor, hardwareId: string) =>
	findProtocol(repo, actor, hardwareId, 1)
export const findV2 = (repo: DisplayRepository, actor: Actor, hardwareId: string) =>
	findProtocol(repo, actor, hardwareId, 2)

// La activa siempre existe: create la inserta, setActive exige que exista y deleteTemplate no la borra.
export const activeTemplate = async (repo: DisplayRepository, d: DisplayRecord) =>
	(await repo.findTemplate(d.id, d.activeTemplateId))!
// Las plantillas 2.x se guardan en la misma columna que las 1.x.
export const activeTemplateV2 = async (repo: DisplayRepository, d: DisplayRecord) =>
	(await activeTemplate(repo, d)) as unknown as TemplateV2
