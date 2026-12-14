// Pantallas compartidas y salas de chat (docs/compartir-pantallas/)
import { z } from 'zod'
import type { AssetInput, TemplateV2, VarsValue } from './v2'

/** «Ver» va implícito en todo invitado. Borrar, tokens, webhooks, constantes y ajustes nunca se comparten. */
export const Permission = z.enum(['mensajes', 'datos', 'plantillas'])
export type Permission = z.infer<typeof Permission>
export const MAX_MEMBERS = 5 // invitados por pantalla
export const MESSAGE_DAYS = 30

const Username = z.string().trim().min(1).max(40)
const Permissions = z.array(Permission).max(3).default([])

export const InviteInput = z.object({ username: Username, permissions: Permissions, link: z.boolean().default(false) })
export const MemberPatchInput = z.object({ permissions: Permissions })
export const SharingPatchInput = z.object({ paused: z.boolean() })
// `link`: con qué pantalla propia se corresponde a quien pidió vincular, y qué se le deja hacer en ella
export const AcceptInput = z.object({ link: z.object({ deviceId: z.string(), permissions: Permissions }).optional() })
export const SharedMessageInput = z.object({ name: z.string(), v: z.unknown().optional() })
export const SharedTemplateInput = z.union([
	z.strictObject({ templateId: z.string().max(40) }),
	z.strictObject({ libraryId: z.uuid() }),
])
export const BlockInput = z.object({ username: Username })
export const RoomInput = z.object({ name: z.string().trim().min(1).max(60) })
export const RoomInviteInput = z.object({ username: Username })
export const RoomJoinInput = z.object({ deviceId: z.string().optional() })
export const RoomMessageInput = z.object({ text: z.string().trim().min(1).max(120) })

export type Activity = { id: string; who: string; action: string; detail: string; at: string }
export type Members = {
	paused: boolean
	members: { userId: string; username: string; status: 'invited' | 'active'; permissions: Permission[] }[]
	activity: Activity[]
}
export type SharedList = {
	invitations: { id: string; name: string; owner: string; permissions: Permission[]; link: boolean }[]
	displays: { id: string; name: string; owner: string; permissions: Permission[]; paused: boolean }[]
	blocks: { userId: string; username: string }[]
}
export type SharedView = {
	id: string
	name: string
	owner: string
	isOwner: boolean
	online: boolean
	permissions: Permission[]
	template: TemplateV2
	rev: string
	vars: Record<string, VarsValue>
	templates: { id: string; enabled: boolean }[]
	activity: Activity[]
	/** Mis pantallas en las que su dueño está invitado: la otra mitad de un vínculo. */
	linked: { id: string; name: string }[]
}
export type SharedAssets = Record<string, AssetInput>
export type Room = { id: string; name: string; owner: string; status: 'invited' | 'active' }
export type RoomDetail = {
	id: string
	name: string
	owner: string
	isOwner: boolean
	/** La mía: «invited» hasta que acepto. */
	status: 'invited' | 'active'
	/** La pantalla mía en la que salen los mensajes, si elegí una. */
	screen: string | null
	members: { userId: string; username: string; status: 'invited' | 'active'; hasScreen: boolean }[]
	messages: { id: string; author: string; text: string; at: string; mine: boolean }[]
}
