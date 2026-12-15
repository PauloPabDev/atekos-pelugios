// Las llamadas de la ronda 2.4 al detalle de una pantalla (SPEC-2.4 §5.3, §6, §8, §9). Los tipos son los de la API (m24.ts).
import type { ActionDelivery, ActionRule, ActionRuleInput, TemplateDocs, TemplateDocsRecord } from '@atekos/shared/v2'
import { request, type AssetMeta } from '../../api'

const disp = (deviceId: string) => `/displays/${encodeURIComponent(deviceId)}`

/** Lo que el servidor añade al detalle de una pantalla 2.x en la 2.4 */
export type DetailExtras = {
	rev?: string
	docs?: { short: string; hasInstructions: boolean }
	/** solo en la respuesta de guardar una plantilla: las variables que la nueva ya no declara */
	prunedVars?: string[]
	assets: (AssetMeta & { usedByActive?: boolean })[]
}

export type Docs = TemplateDocs & { instructions?: string }
export const getDocs = (id: string) => request<Docs>('GET', `${disp(id)}/docs`)
export const getTemplateDocs = (id: string, templateId: string) =>
	request<TemplateDocsRecord>('GET', `${disp(id)}/templates/${encodeURIComponent(templateId)}/docs`)
export const putTemplateDocs = (id: string, templateId: string, instructions: string) =>
	request<TemplateDocsRecord>('PUT', `${disp(id)}/templates/${encodeURIComponent(templateId)}/docs`, { instructions })

export const pressButton = (id: string, press: 'short' | 'long', button = 0) =>
	request<{ ok: true }>('POST', `${disp(id)}/buttons`, { button, press })
export const resetDisplay = (id: string, mode: 'soft' | 'hard') =>
	request<{ ok: true }>('POST', `${disp(id)}/reset`, { mode })

export const listActions = (id: string) => request<ActionRule[]>('GET', `${disp(id)}/actions`)
export const putActions = (id: string, actions: ActionRuleInput[]) =>
	request<ActionRule[]>('PUT', `${disp(id)}/actions`, actions)
export const testAction = (id: string, actionId: string, data?: Record<string, string | number | boolean | null>) =>
	request<ActionDelivery>('POST', `${disp(id)}/actions/${encodeURIComponent(actionId)}/test`, data ? { data } : {})
export const listDeliveries = (id: string) => request<ActionDelivery[]>('GET', `${disp(id)}/actions/deliveries`)

export const deleteUnusedAssets = (id: string) =>
	request<{ deleted: string[] }>('DELETE', `${disp(id)}/assets?unused=true`)

export type Scalar = string | number | boolean | null
/** Una fila del historial (`kind` llega con `kind=alert|all`; sin él, solo eventos) */
export type ActivityRow =
	| { kind?: 'event'; ts: string; name: string; data: Record<string, Scalar>; id: number }
	| { kind: 'alert'; ts: string; code: string; level: 'info' | 'warn' | 'error'; msg: string; data: Record<string, Scalar>; id: number }
export const listActivity = (id: string, kind: 'event' | 'alert' | 'all' = 'all', limit = 100) =>
	request<ActivityRow[]>('GET', `${disp(id)}/events?kind=${kind}&limit=${limit}`)
