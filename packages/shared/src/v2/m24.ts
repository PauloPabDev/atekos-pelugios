// MetaDisplay 2.4 (SPEC-2.4): esquemas de los cables y de la REST nuevos. Los usan el servidor (apps/api) y la web.
// Lo que ya existía (plantilla, hello, vars…) vive en schemas.ts; aquí solo lo que trae la 2.4.
import { z } from 'zod'
import { ALERT_CODE, ALERT_LEVELS, EVENT_NAME, LIMITS, TEMPLATE_ID, VAR_NAME } from './schemas'

const int = z.number().int().min(0)
const iso = z.string()

// ---------- Cables (§5.1, §6.1, §6.2, §10) ----------

const scalar = z.union([z.string().max(200), z.number().finite(), z.boolean(), z.null()])
/** placa → servidor. `id` es el mismo contador que `event` (mismo reintento, mismo `ack`). */
export const AlertMessage = z.object({
	type: z.literal('alert'),
	id: int,
	code: z.string().regex(ALERT_CODE),
	level: z.enum(ALERT_LEVELS),
	msg: z.string().refine((s) => new TextEncoder().encode(s).length <= LIMITS.alertMsgBytes, `msg ≤ ${LIMITS.alertMsgBytes} B`),
	data: z
		.record(z.string(), scalar)
		.refine((d) => Object.keys(d).length <= 8, 'Máximo 8 claves')
		.default({}),
})
export type AlertMessage = z.infer<typeof AlertMessage>

/** servidor → placa: confirma una alerta (como el `ack` de un `event`). */
export const AlertAckMessage = z.object({ type: z.literal('ack'), of: z.literal('alert'), id: int })
export type AlertAckMessage = z.infer<typeof AlertAckMessage>

/** servidor → placa (caps.ext ≥ 2): pulsación simulada del botón `btn`. */
export const PressCmd = z.object({
	type: z.literal('cmd'),
	op: z.literal('press'),
	btn: int.max(15),
	kind: z.enum(['short', 'long']),
})
export type PressCmd = z.infer<typeof PressCmd>

/** servidor → placa (caps.ext ≥ 2): formateo suave o duro (§2). */
export const ResetCmd = z.object({ type: z.literal('cmd'), op: z.literal('reset'), mode: z.enum(['soft', 'hard']) })
export type ResetCmd = z.infer<typeof ResetCmd>

// ---------- Enrolment (§3) ----------

const HEX64 = /^[0-9a-f]{64}$/i
/** POST /api/v1/enroll (la placa, sin sesión). */
export const EnrollInput = z.object({
	deviceId: z.string().regex(/^md-[0-9a-fA-F]{12}$/),
	secret: z.string().regex(HEX64),
	fw: z.string().min(1).max(64),
})
export type EnrollInput = z.infer<typeof EnrollInput>

export const EnrollPending = z.object({
	state: z.literal('pending'),
	claimUrl: z.string(),
	expiresInS: int,
	pollToken: z.string(),
	pollEveryMs: int,
	takeover: z.boolean().optional(),
})
export const EnrollClaimed = z.object({
	state: z.literal('claimed'),
	token: z.string().startsWith('dmt_'),
	server: z.string(),
	name: z.string(),
})
export const EnrollResponse = z.union([EnrollPending, EnrollClaimed])
export type EnrollResponse = z.infer<typeof EnrollResponse>

/** GET /api/v1/enroll/poll. El 410 `{state:'expired'}` no es esto: la placa pide otro enroll. */
export const PollResponse = z.union([z.object({ state: z.literal('pending') }), EnrollClaimed])
export type PollResponse = z.infer<typeof PollResponse>

// ---------- Vinculación desde la web (§3.2) ----------

/** GET /api/v1/claims/:code */
export const ClaimInfo = z.object({
	deviceId: z.string(),
	shortId: z.string().length(4),
	fw: z.string(),
	expiresAt: iso,
	takeover: z.boolean(),
	displayName: z.string().optional(), // solo se le dice a la cuenta dueña de la pantalla
})
export type ClaimInfo = z.infer<typeof ClaimInfo>

/** POST /api/v1/claims/:code */
export const ClaimInput = z.object({ name: z.string().trim().min(1).max(80).optional() })
export type ClaimInput = z.infer<typeof ClaimInput>

/** Lo que devuelven GET /displays y POST /claims/:code. */
export const DisplaySummary = z.object({
	id: z.uuid(),
	deviceId: z.string(),
	name: z.string(),
	protocol: z.literal(2).optional(),
	activeTemplateId: z.string(),
	online: z.boolean(),
	lastSeenAt: z.string().nullable(),
	createdAt: z.string(),
	updatedAt: z.string(),
})
export type DisplaySummary = z.infer<typeof DisplaySummary>

// ---------- Tiempo real (§7): GET /api/v1/stream ----------

export const LiveDisplay = z.object({
	id: z.uuid(),
	hardwareId: z.string(),
	name: z.string(),
	online: z.boolean(),
	lastSeenAt: z.string().nullable(),
	connectedSince: iso.optional(),
	fw: z.string().optional(),
	rssi: z.number().optional(),
	rev: z.string().optional(),
	templateId: z.string().optional(),
})
export type LiveDisplay = z.infer<typeof LiveDisplay>

export const PRESENCE_REASONS = ['closed', 'timeout', 'replaced', 'revoked'] as const
const displayId = z.uuid()

/** `event:` (tipo) y `data:` (JSON) de cada mensaje SSE. */
export const StreamEvents = {
	snapshot: z.object({ displays: z.array(LiveDisplay) }),
	presence: z.object({
		displayId,
		online: z.boolean(),
		at: iso,
		reason: z.enum(PRESENCE_REASONS).optional(),
		connectedSince: iso.optional(),
	}),
	info: z.object({
		displayId,
		rssi: z.number().optional(),
		heap: z.number().optional(),
		fs: z.number().optional(),
		uptime: z.number().optional(),
		fw: z.string().optional(),
		errors: z.number().optional(),
	}),
	template: z.object({ displayId, templateId: z.string(), rev: z.string() }),
	vars: z.object({ displayId, keys: z.array(z.string()).nullable() }),
	event: z.object({ displayId, name: z.string(), data: z.record(z.string(), scalar), at: iso, id: int }),
	alert: z.object({
		displayId,
		code: z.string(),
		level: z.enum(ALERT_LEVELS),
		msg: z.string(),
		data: z.record(z.string(), scalar).optional(),
		at: iso,
	}),
	delivery: z.object({
		displayId,
		actionId: z.string(),
		ok: z.boolean(),
		status: z.number().optional(),
		ms: z.number(),
		at: iso,
		error: z.string().optional(),
	}),
	claimed: z.object({ displayId, deviceId: z.string() }),
	deleted: z.object({ displayId }),
} as const
export type StreamEventName = keyof typeof StreamEvents
export type StreamEvent = {
	[K in StreamEventName]: { type: K; data: z.infer<(typeof StreamEvents)[K]> }
}[StreamEventName]
export type StreamEventOf<K extends StreamEventName> = z.infer<(typeof StreamEvents)[K]>

// ---------- Acciones HTTP (§5.3) ----------

/** `on`: un evento de la plantilla, `alert:<code>` o `alert:*`. */
export const ACTION_ON = new RegExp(`^(?:alert:(?:\\*|${ALERT_CODE.source.slice(1, -1)})|${EVENT_NAME.source.slice(1, -1)})$`)
export const ACTION_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
export const MAX_ACTIONS = 10

const Template = z.string().max(2048)
export const ActionBody = z.discriminatedUnion('type', [
	z.object({ type: z.literal('none') }),
	z.object({ type: z.literal('json'), content: z.union([z.string().max(4096), z.record(z.string(), z.string().max(1024))]) }),
	z.object({ type: z.literal('form'), content: z.record(z.string(), z.string().max(1024)) }),
])
export type ActionBody = z.infer<typeof ActionBody>

const ActionFields = {
	on: z.string().regex(ACTION_ON),
	name: z.string().trim().min(1).max(60),
	enabled: z.boolean().default(true),
	method: z.enum(ACTION_METHODS).default('POST'),
	url: Template,
	query: z.record(z.string().max(40), z.string().max(512)).optional(),
	headers: z.record(z.string().max(40), z.string().max(512)).optional(),
	body: ActionBody.optional(),
	sign: z.boolean().optional(),
	applyResponseVars: z.boolean().optional(),
}

/** PUT /displays/:id/actions: la lista entera. Sin `id` = acción nueva; sin `secret` se conserva el anterior. */
export const ActionRuleInput = z.object({
	id: z.string().max(64).optional(),
	...ActionFields,
	auth: z
		.discriminatedUnion('type', [
			z.object({ type: z.literal('none') }),
			z.object({ type: z.literal('bearer'), secret: z.string().min(1).max(512).optional() }),
			z.object({
				type: z.literal('header'),
				name: z.string().regex(/^[A-Za-z0-9-]{1,40}$/),
				secret: z.string().min(1).max(512).optional(),
			}),
		])
		.default({ type: 'none' }),
})
export type ActionRuleInput = z.input<typeof ActionRuleInput>

/** Lo que devuelve la API: el secreto nunca (`hasSecret`). `signSecret` solo al activar `sign`, una sola vez. */
export const ActionRule = z.object({
	id: z.string(),
	...ActionFields,
	auth: z.discriminatedUnion('type', [
		z.object({ type: z.literal('none') }),
		z.object({ type: z.literal('bearer'), hasSecret: z.boolean() }),
		z.object({ type: z.literal('header'), name: z.string(), hasSecret: z.boolean() }),
	]),
	signSecret: z.string().optional(),
})
export type ActionRule = z.infer<typeof ActionRule>

/** Una entrega (GET /displays/:id/actions/deliveries y evento SSE `delivery`). */
export const ActionDelivery = z.object({
	actionId: z.string(),
	event: z.string(),
	ok: z.boolean(),
	status: z.number().optional(),
	ms: z.number(),
	at: iso,
	error: z.string().optional(),
	test: z.boolean().optional(),
})
export type ActionDelivery = z.infer<typeof ActionDelivery>

/** POST /displays/:id/actions/:actionId/test. `data` rellena los {{data.x}}. */
export const ActionTestInput = z.object({ data: z.record(z.string().regex(VAR_NAME), scalar).optional() }).default({})
export type ActionTestInput = z.input<typeof ActionTestInput>

// ---------- Control (§6) ----------

export const ButtonInput = z.object({ button: int.max(15).default(0), press: z.enum(['short', 'long']) })
export type ButtonInput = z.input<typeof ButtonInput>
export const ResetInput = z.object({ mode: z.enum(['soft', 'hard']) })
export type ResetInput = z.infer<typeof ResetInput>

// ---------- Variables y assets (§8) ----------

/** Lo que devuelven PUT template y edit_template: las variables que ya no declara la plantilla nueva. */
export const PrunedVars = z.object({ prunedVars: z.array(z.string()) })
export type PrunedVars = z.infer<typeof PrunedVars>

// ---------- Documentación (§9) ----------

export const MAX_DOCS_BYTES = 16 * 1024
/** PUT /displays/:id/templates/:templateId/docs. Vacío = quitarlas. */
export const TemplateDocsInput = z.object({
	instructions: z.string().refine((s) => new TextEncoder().encode(s).length <= MAX_DOCS_BYTES, 'Máximo 16 KB'),
})
export type TemplateDocsInput = z.infer<typeof TemplateDocsInput>
export const TemplateDocsRecord = z.object({
	templateId: z.string().regex(TEMPLATE_ID),
	instructions: z.string(),
	updatedAt: iso.nullable(),
})
export type TemplateDocsRecord = z.infer<typeof TemplateDocsRecord>

/** `get_display.docs` */
export const DocsSummary = z.object({ short: z.string(), hasInstructions: z.boolean() })
export type DocsSummary = z.infer<typeof DocsSummary>

// ---------- Historial (§5.4) ----------

export const EVENT_KINDS = ['event', 'alert', 'all'] as const
export const EventsQuery = z.object({
	kind: z.enum(EVENT_KINDS).default('event'),
	limit: z.coerce.number().int().min(1).max(200).default(100),
})
export type EventsQuery = z.infer<typeof EventsQuery>
