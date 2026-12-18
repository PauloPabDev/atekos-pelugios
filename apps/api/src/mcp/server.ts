import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z, ZodError } from 'zod'
import { ActionRuleInput, EVENT_KINDS, MAX_ACTIONS } from '@atekos/shared/v2'
import {
	CreateDeviceInput,
	CreateDisplayInput,
	DISPLAY_HEIGHT,
	DISPLAY_WIDTH,
	DisplayCommand,
	DisplayHardwareId,
	DisplayTemplate,
	DisplayTemplateShape,
	DisplayValues,
	PatchDataInput,
	PatchDisplayInput,
	templateVariables,
} from '@atekos/shared'
import { CONTRACT_FILES, contractJson, CONTRACT_V2_FILES, contractV2 } from '../contract'
import type { Container } from '../container'
import type { Actor } from '../modules/devices/domain/policy'
import { findAdmin, findV1, findV2 } from '../modules/displays/application/access'
import { EditOp, MAX_EDIT_OPS } from '../modules/displays/application/mdp2/edit'
import { invalid, issue } from '../modules/displays/application/mdp2/issues'
import { AppError, TooManyRequests, Unprocessable } from '../shared/errors'
import { hit } from '../shared/rate-limit'
import { fetchImage } from './fetch-image'
import { displayGuide, GUIDE_URI, MB } from './guide'
import { GUIDE_V2_URI, guideV2 } from './guide-v2'
import {
	FITS,
	fitsCanvas,
	IMAGE_TTL_SEC,
	MAX_SOURCE_BYTES,
	resolveRefs,
	storeImage,
	toDisplayImage,
	withRefs,
} from './images'
import { registerSimpleTools, SIMPLE_INSTRUCTIONS } from './simple'
import { SKILL_NAMES, SKILLS, skillText, skillUri } from './skills'

const W = DISPLAY_WIDTH
const H = DISPLAY_HEIGHT

const INSTRUCTIONS = `${SIMPLE_INSTRUCTIONS}

---

AVANZADO. Servidor atekos-pelugios: dispositivos (estado on/off y data libre) y pantallas MetaDisplay del usuario que autorizó la conexión. Lo que sigue es para diseñar escenas (plantillas) y configurar la placa; para lo de cada día bastan las ocho de arriba.

set_display_template, get_display_template, update_display_data y upload_display_image sirven para TODAS las pantallas: en una 2 aceptan el formato 2.
La placa va en una base, en horizontal: diseña las plantillas 2 con screen.rot 90 (320×172) salvo que el usuario pida otra cosa. Antes de mandar una plantilla grande o muchas imágenes, consulta get_display.info: limits (lo que admite la placa) y mem (firmware 2.3: RAM y almacenamiento libres, en bytes).

Antes de diseñar algo, lee las skills (list_skills y get_skill; también son prompts y recursos): enseñan capas, pixel-art, animaciones con botones, lógica, juegos, datos y el flujo de trabajo.

Pantallas MetaDisplay 2 (protocolo 2, las de hoy):
- Una pantalla (deviceId «md-» + 12 hex) tiene una PLANTILLA activa (capas, elementos, expresiones, reglas y animaciones), sus ASSETS (imágenes) y sus VARS (los datos en vivo).
- Flujo: get_display_guide (léela una vez) → list_displays o create_display → [upload_asset_v2] → validate_template_v2 → preview_display (devuelve la imagen: mírala) → set_template_v2 → set_vars.
- Para cambiar un número, un texto o un color ligado a una variable usa set_vars, NO vuelvas a subir la plantilla. send_event dispara las reglas on:event; manage_actions lleva los eventos y alertas de la pantalla a una URL (con auth por token).
- Para retocar capas, elementos, reglas o variables de una plantilla usa edit_template (por partes): no la reenvíes entera. get_display_asset enseña una imagen subida y get_display_state lo que la placa tiene ahora mismo.
- 2.1 (cycle, listas, funciones, bucles, on:frame…) necesita firmware 2.1: si no, unsupported_by_device.
- Configurar la placa: set_display_constants (valores propios de esa pantalla), send_display_command (brillo, giro, hora, reinicio) y create_display_token (el token que se mete en la placa; solo si el usuario marcó ese permiso al conectar).
- No gestiones versiones ni rev: los pone el servidor.
- Los errores traen issues [{ path, code, message, hint }]: corrige lo que dicen y reintenta.

MetaDisplay 1.x (histórico, solo pantallas con protocol 1; get_display no muestra protocol en ellas): guía con get_display_guide protocol 1; se manejan con esas cuatro herramientas. Las herramientas _v2 sobre una 1.x devuelven protocol_mismatch.
- No puedes borrar pantallas ni dispositivos. Solo creas tokens de conexión de pantalla (display:connect), nunca de otra clase: hazlo solo si el usuario lo pide, dáselo a él y no lo guardes en plantillas ni variables.`

const DeviceId = z.uuid().describe('id (uuid) del dispositivo')
const HardwareId = DisplayHardwareId.describe('deviceId de la pantalla: «md-» + 12 hex, p. ej. md-34B7DA01ABCD')
const TemplateId = z.string().min(1).max(64).describe('id de una plantilla guardada (get_display.templates)')
const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/)

const ok = (v: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(v) }] })
const fail = (v: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(v) }], isError: true })
const Json = z.record(z.string(), z.unknown()) // lo valida el caso de uso, que devuelve issues con path y hint
const read = { readOnlyHint: true, openWorldHint: false }
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }

// Un servidor por petición (el transporte es sin estado), con el actor del token OAuth ya resuelto.
// Llama a los mismos casos de uso que la REST: permisos, validación, caché y eventos son los mismos.
export function buildMcpServer(c: Container, actor: Extract<Actor, { kind: 'token' }>) {
	const server = new McpServer({ name: 'atekos-pelugios', version: '2.0.0' }, { instructions: INSTRUCTIONS })
	const d = c.devices
	const s = c.displays

	// Los errores del dominio (404, 403, 409, 422 con issues…) son un resultado de la herramienta, no un fallo del protocolo.
	const run = async <T>(fn: () => Promise<T>, done: (v: T) => CallToolResult = ok) => {
		try {
			return done(await fn())
		} catch (err) {
			if (err instanceof AppError) return fail({ error: err.code, message: err.message, issues: err.issues })
			if (err instanceof ZodError) return fail({ error: 'validation', issues: err.issues })
			c.logger.error({ err }, 'mcp: error no controlado')
			return fail({ error: 'internal', message: 'Error interno' })
		}
	}
	// Primero las ocho de cada día; las de siempre quedan como avanzadas.
	registerSimpleTools(server, c, actor, run)

	const guide = displayGuide(c.env.DISPLAY_MAX_TEMPLATE_BYTES)
	// Las plantillas salen con las imágenes por referencia (la IA no copia el base64) y con las variables que nombran.
	const detail = <T extends { template: DisplayTemplate }>(v: T) => ({
		...v,
		template: withRefs(v.template),
		variables: templateVariables(v.template),
	})

	server.registerTool(
		'list_devices',
		{ title: 'Listar dispositivos', description: 'Lista los dispositivos del usuario.', annotations: read },
		() => run(() => d.list.execute(actor)),
	)
	server.registerTool(
		'get_device',
		{
			title: 'Ver dispositivo',
			description: 'Devuelve un dispositivo con su estado y sus datos.',
			inputSchema: { id: DeviceId },
			annotations: read,
		},
		({ id }) => run(() => d.get.execute(actor, id)),
	)
	server.registerTool(
		'create_device',
		{
			title: 'Crear dispositivo',
			description:
				'Crea un dispositivo. slug: minúsculas, números y guiones (único por usuario). type: light, switch, sensor o generic. Privado por defecto.',
			inputSchema: CreateDeviceInput.shape,
			annotations: write,
		},
		(input) => run(() => d.create.execute(actor, input)),
	)
	server.registerTool(
		'set_device_state',
		{
			title: 'Encender o apagar',
			description: 'Fija el estado on/off (state) de un dispositivo.',
			inputSchema: { id: DeviceId, state: z.boolean() },
			annotations: { ...write, idempotentHint: true },
		},
		({ id, state }) => run(() => d.setState.execute(actor, id, state, 'http')),
	)
	server.registerTool(
		'update_device_data',
		{
			title: 'Actualizar datos del dispositivo',
			description:
				'Merge superficial sobre data: las claves enviadas se sustituyen y las demás se conservan. Ej.: { "brillo": 80 }.',
			inputSchema: { id: DeviceId, data: PatchDataInput },
			annotations: { ...write, idempotentHint: true },
		},
		({ id, data }) => run(() => d.patchData.execute(actor, id, data)),
	)

	// ---------- Pantallas MetaDisplay (docs/MCP.md y la guía de guide.ts) ----------

	server.registerTool(
		'get_display_guide',
		{
			title: 'Guía de las pantallas',
			description:
				'Guía (Markdown) para escribir plantillas. protocol 2 (por defecto): formato, elementos, expresiones, reglas, ejemplo completo, recetas y errores comunes de MetaDisplay 2. protocol 1: la guía histórica de las pantallas 1.x. Léela una vez antes de crear o cambiar plantillas.',
			inputSchema: { protocol: z.literal([1, 2]).default(2) },
			annotations: read,
		},
		({ protocol }) => ({ content: [{ type: 'text', text: protocol === 1 ? guide : guideV2() }] }),
	)
	server.registerResource(
		'guia-mdp2',
		GUIDE_V2_URI,
		{ title: 'Guía de MetaDisplay 2', description: 'La misma guía que get_display_guide', mimeType: 'text/markdown' },
		(uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: guideV2() }] }),
	)
	server.registerResource(
		'guia-pantallas',
		GUIDE_URI,
		{
			title: 'Guía de las pantallas MetaDisplay 1.x (histórica)',
			description: 'La misma guía que get_display_guide con protocol 1',
			mimeType: 'text/markdown',
		},
		(uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: guide }] }),
	)

	server.registerTool(
		'list_displays',
		{
			title: 'Listar pantallas',
			description:
				'Lista las pantallas MetaDisplay del usuario: deviceId, name, protocol (2; ausente en las 1.x), activeTemplateId, online y lastSeenAt (último contacto de la placa). Úsala para saber qué deviceId pasar al resto de herramientas.',
			annotations: read,
		},
		() => run(() => s.list.execute(actor)),
	)
	server.registerTool(
		'get_display',
		{
			title: 'Ver pantalla',
			description: [
				'Estado completo de una pantalla. Léela antes de cambiar nada.',
				'MetaDisplay 2 (protocol 2): template (la activa), rev, version, templates, vars, assets, info (último hello o info de la placa: fw, caps, limits = topes { tpl, msg, assets, vars, nodes, keys } y, con firmware 2.3, mem = { heap: RAM libre, block: mayor bloque libre, fs: almacenamiento libre, arena, state } en bytes; consúltalo antes de mandar plantillas grandes) y online.',
				'En una 1.x devuelve: template (la plantilla activa, con cada imagen como data "ref:…"), variables (las que nombra la plantilla activa), templates (las guardadas: [{ id, version }], para saber qué version subir), values (los datos actuales: las variables), online, lastSeenAt (último contacto) e info (ficha de la placa o null: info.buttons = botones físicos { button, name, gpio }, info.display = { width, height, touch, buttons, driver }, firmware, board, capabilities).',
			].join(' '),
			inputSchema: { deviceId: HardwareId },
			annotations: read,
		},
		({ deviceId }) =>
			run(async (): Promise<unknown> => {
				const { protocol } = await findAdmin(s.repo, actor, deviceId)
				return protocol === 2 ? s.v2.get.execute(actor, deviceId) : detail(await s.get.execute(actor, deviceId))
			}),
	)
	server.registerTool(
		'get_display_template',
		{
			title: 'Ver plantilla',
			description:
				'Devuelve una plantilla completa de la pantalla: la activa si no pasas templateId, o la guardada con ese id. Para modificarla, léela, cambia lo necesario y guárdala con set_display_template (en 1.x sube también version; sus imágenes vienen como data "ref:…", que se acepta tal cual).',
			inputSchema: { deviceId: HardwareId, templateId: TemplateId.optional() },
			annotations: read,
		},
		({ deviceId, templateId }) =>
			run(async (): Promise<unknown> => {
				const display = await findAdmin(s.repo, actor, deviceId)
				if (display.protocol === 2) {
					const id = templateId ?? display.activeTemplateId
					const found = (await s.repo.listTemplatesV2(display.id)).find((x) => x.template.id === id)
					if (!found) throw new AppError(404, 'not_found', `No existe la plantilla ${id}`)
					return found.template
				}
				const { template } = await s.get.execute(actor, deviceId)
				const t =
					templateId === undefined || templateId === template.id
						? template
						: (await s.listTemplates.execute(actor, deviceId)).find((x) => x.id === templateId)
				if (!t) throw new AppError(404, 'not_found', `No existe la plantilla ${templateId}`)
				return withRefs(t)
			}),
	)
	server.registerTool(
		'create_display',
		{
			title: 'Crear pantalla',
			description:
				'Da de alta una pantalla MetaDisplay con su deviceId físico, en protocolo 2. Empieza con la plantilla «inicio», en horizontal, que muestra el nombre y la variable «mensaje». protocol 1 solo para una placa con firmware 1.x.',
			inputSchema: { ...CreateDisplayInput.shape, protocol: z.literal([1, 2]).default(2) },
			annotations: write,
		},
		(input) => run(() => s.create.execute(actor, input)),
	)
	// Las cuatro herramientas de siempre sirven para las dos clases de pantalla: el protocolo lo pone la pantalla, no la IA.
	const protocolOf = async (deviceId: string) => (await findAdmin(s.repo, actor, deviceId)).protocol
	// Un cliente con la lista de herramientas anterior está obligado a mandar version, elements y actions.
	const withoutV1Filler = (t: Record<string, unknown>) => {
		if (!('layers' in t)) return t
		const empty = (k: string, v: unknown) => (k === 'elements' || k === 'actions') && Array.isArray(v) && !v.length
		return Object.fromEntries(Object.entries(t).filter(([k, v]) => k !== 'version' && !empty(k, v)))
	}
	const saveV2 = async (deviceId: string, template: unknown) => {
		const saved = await s.v2.putTemplate.execute(actor, deviceId, template)
		const { activeTemplateId, rev, version, online, vars, templates, assets, prunedVars } = saved
		return { deviceId: saved.deviceId, activeTemplateId, rev, version, online, vars, prunedVars, templates, assets }
	}
	server.registerTool(
		'set_display_template',
		{
			title: 'Guardar plantilla',
			description: [
				'Guarda y activa una plantilla en la pantalla; si está conectada la recibe al momento. Vale para cualquier pantalla.',
				'MetaDisplay 2 (las de hoy): { "id", "screen": { "rot": 0|90|180|270, "bg", "fps" }, "vars", "layers", "timelines", "rules" }. Usa horizontal (rot 90, 320×172) salvo que el usuario pida otra cosa; antes de una plantilla grande mira get_display.info (limits, mem). Formato completo: get_display_guide. No mandes version ni rev.',
				`MetaDisplay 1.x (protocol 1, histórico): { "id", "version", "rotation", "background", "elements", "actions" } sobre ${W}×${H}; detalle en get_display_guide con protocol 1.`,
				'Si no es válida devuelve invalid_template con issues (ruta y motivo).',
				'Ej.: { "deviceId": "md-34B7DA01ABCD", "template": { "id": "hola", "screen": { "rot": 90 }, "layers": [ { "id": "base", "items": [ { "type": "text", "x": 160, "y": 70, "text": "Hola", "size": 32, "align": "center" } ] } ] } }',
			].join(' '),
			inputSchema: {
				deviceId: HardwareId,
				template: Json,
				activate: z.boolean().default(true).describe('false = guardar sin activar (solo 1.x)'),
			},
			annotations: { ...write, idempotentHint: true },
		},
		({ deviceId, template, activate }) =>
			run(async (): Promise<unknown> => {
				if ((await protocolOf(deviceId)) === 2) {
					if (!activate)
						throw Unprocessable('not_supported', 'En MetaDisplay 2 guardar una plantilla siempre la activa')
					return saveV2(deviceId, withoutV1Filler(template))
				}
				const display = await findV1(s.repo, actor, deviceId)
				const shaped = DisplayTemplateShape.safeParse(template)
				const resolved = shaped.success
					? await resolveRefs(shaped.data as DisplayTemplate, { redis: c.redis, repo: s.repo, displayId: display.id })
					: template
				const r = DisplayTemplate.safeParse(resolved)
				if (!r.success) throw Unprocessable('invalid_template', 'Plantilla inválida', r.error.issues)
				return detail(
					activate
						? await s.putTemplate.execute(actor, deviceId, r.data)
						: await s.putTemplateById.execute(actor, deviceId, r.data.id, r.data),
				)
			}),
	)
	server.registerTool(
		'update_display',
		{
			title: 'Renombrar o cambiar de plantilla',
			description:
				'Cambia el nombre de la pantalla y/o activa una plantilla ya guardada (activeTemplateId); la pantalla conectada la recibe con sus datos al momento. Una plantilla que no existe → 422 template_not_found. Ej.: { "deviceId": "md-34B7DA01ABCD", "activeTemplateId": "noche.v1" }',
			inputSchema: { deviceId: HardwareId, ...PatchDisplayInput.shape },
			annotations: { ...write, idempotentHint: true },
		},
		({ deviceId, ...patch }) => run(() => s.patch.execute(actor, deviceId, patch)),
	)
	server.registerTool(
		'delete_display_template',
		{
			title: 'Borrar plantilla',
			description:
				'Borra una plantilla guardada de la pantalla. La activa no se puede borrar (409 conflict): activa antes otra con update_display. No borra la pantalla ni sus datos.',
			inputSchema: { deviceId: HardwareId, templateId: TemplateId },
			annotations: { ...write, destructiveHint: true, idempotentHint: true },
		},
		({ deviceId, templateId }) =>
			run(async () => {
				await s.deleteTemplate.execute(actor, deviceId, templateId)
				return { ok: true }
			}),
	)
	server.registerTool(
		'update_display_data',
		{
			title: 'Cambiar los datos de la pantalla',
			description: [
				'Manda un mensaje de actualización: valores para las variables de la plantilla; la pantalla redibuja al momento. Vale para cualquier pantalla (en MetaDisplay 2 es lo mismo que set_vars).',
				'Por defecto hace merge: solo cambian las claves enviadas. replace:true sustituye TODOS los valores.',
				'Valores: texto, número, booleano o null. MetaDisplay 2: texto ≤ 200 bytes con tildes. 1.x: texto ≤ 140 en ASCII, como mucho 64 claves.',
				'Ej.: { "deviceId": "md-34B7DA01ABCD", "values": { "temp": 31.5, "alarma": true } }',
			].join(' '),
			inputSchema: {
				deviceId: HardwareId,
				values: Json,
				replace: z.boolean().default(false).describe('true = sustituir todos los valores'),
			},
			annotations: { ...write, idempotentHint: true },
		},
		({ deviceId, values, replace }) =>
			run(async (): Promise<unknown> => {
				if ((await protocolOf(deviceId)) === 2)
					return s.v2.setVars.execute(actor, deviceId, values, replace ? 'replace' : 'merge')
				const v1 = DisplayValues.parse(values)
				return replace ? s.putData.execute(actor, deviceId, v1) : s.patchData.execute(actor, deviceId, v1)
			}),
	)
	server.registerTool(
		'send_display_command',
		{
			title: 'Brillo y comandos de la pantalla',
			description:
				'BRILLO y otros comandos a la placa conectada. 1.x y 2: { "type": "display.brightness", "percent": 0–50 } fija el brillo; { "type": "display.refresh" } redibuja (en una 2, la vuelve a sincronizar); { "type": "display.info" } pide la ficha de la placa (llega a get_display.info en unos segundos). Solo 2: { "op": "rotate", "rot": 0|90|180|270 }, { "op": "tz", "offset": segundos respecto a UTC }, { "op": "reboot" }, { "op": "reset", "mode": "soft" } (formateo suave, firmware 2.4: la placa borra WiFi, plantilla, imágenes y variables guardadas y reabre el portal; conserva su cuenta; el duro no se ofrece aquí) y { "op": "clear" } (la placa olvida su plantilla hasta un refresh y borra sus variables `persist`, récords incluidos; el servidor no borra nada). Sin conexión → 409 device_offline. Queda auditado.',
			inputSchema: {
				deviceId: HardwareId,
				command: z.union([
					DisplayCommand,
					z.object({
						op: z.enum(['rotate', 'tz', 'reboot', 'clear', 'reset']),
						rot: z.number().optional(),
						offset: z.number().optional(),
						mode: z.literal('soft').optional(),
					}),
				]),
			},
			annotations: write,
		},
		({ deviceId, command }) =>
			run(async () => {
				if ('op' in command && command.op === 'reset') await s.v2.reset.execute(actor, deviceId, { mode: 'soft' })
				else if ('op' in command) await s.v2.sendCmd.execute(actor, deviceId, command)
				else await s.sendCommand.execute(actor, deviceId, command)
				return { ok: true }
			}),
	)
	server.registerTool(
		'list_display_events',
		{
			title: 'Ver eventos de la pantalla',
			description:
				'Historial, del más reciente al más antiguo. MetaDisplay 2: kind "event" (por defecto) = los `send` de la plantilla (name, data, id, boot, ts); "alert" = las alertas de la placa (code, level info|warn|error, msg, data: WiFi débil, poca memoria…, o las de una acción `alert` de la plantilla); "all" = ambas mezcladas, con kind en cada una. 1.x: toques y botones físicos con actionId, source (touch | button), button, press (short | long), x, y, templateId, status (ok | rejected | error) y toast. Sirve para comprobar que una acción funciona.',
			inputSchema: {
				deviceId: HardwareId,
				limit: z.number().int().min(1).max(200).default(20),
				kind: z.enum(EVENT_KINDS).default('event').describe('solo MetaDisplay 2'),
			},
			annotations: read,
		},
		({ deviceId, limit, kind }) =>
			run(async (): Promise<unknown> => {
				const { protocol } = await findAdmin(s.repo, actor, deviceId)
				return protocol === 2
					? s.v2.listEvents.execute(actor, deviceId, limit, kind)
					: s.listEvents.execute(actor, deviceId, limit)
			}),
	)
	const sourceFile = (url: string | undefined, base64: string | undefined) => {
		const bad = (code: string, message: string, status = 422) =>
			invalid(
				code,
				message,
				[issue('bad_value', message, 'Usa una URL https de un PNG/JPEG, o base64', '/url')],
				status,
			)
		if ((url === undefined) === (base64 === undefined))
			throw bad('invalid_input', 'Pasa exactamente uno de url o base64')
		return url === undefined
			? Promise.resolve(Buffer.from(base64!.replace(/^data:[^,]*,/, ''), 'base64'))
			: fetchImage(url).catch((err: unknown) => {
					throw err instanceof AppError ? bad(err.code, err.message, err.status) : err
				})
	}
	type AssetOptions = {
		w?: number | undefined
		h?: number | undefined
		fit: 'contain' | 'cover' | 'stretch'
		frames: number
	}
	const uploadV2 = async (
		deviceId: string,
		assetId: string,
		url: string | undefined,
		base64: string | undefined,
		opts: AssetOptions,
	) => {
		await findV2(s.repo, actor, deviceId) // antes de descargar nada
		// el mismo cupo que la subida por REST
		if (!(await hit(c.redis, 'asset-upload', actor.userId, 60, 60))) throw TooManyRequests()
		return s.v2.uploadAsset.execute(actor, deviceId, assetId, await sourceFile(url, base64), opts)
	}
	server.registerTool(
		'upload_display_image',
		{
			title: 'Subir imagen',
			description: [
				`Convierte un PNG o JPEG (url https pública, o base64 del archivo; ≤ ${MB(MAX_SOURCE_BYTES)}) en una imagen de la pantalla. Vale para cualquier pantalla.`,
				'MetaDisplay 2: pasa assetId (a-z, 0-9, - y _); width y height son opcionales y la transparencia se conserva. Úsala como { "type": "image", "asset": assetId, "x": 0, "y": 0 } en set_display_template.',
				`MetaDisplay 1.x: width y height obligatorios (hasta ${W}×${H} o ${H}×${W}); devuelve { ref, element, bytes } y la referencia dura ${IMAGE_TTL_SEC / 3600} h: copia element en los elements de la plantilla (tope ${MB(c.env.DISPLAY_MAX_TEMPLATE_BYTES)}).`,
				'fit: contain (entera), cover (llena y recorta) o fill/stretch (estira).',
			].join(' '),
			inputSchema: {
				deviceId: HardwareId,
				assetId: z.string().optional().describe('MetaDisplay 2: id de la imagen (máx. 24)'),
				url: z.url().optional().describe('URL https de un PNG o JPEG'),
				base64: z.string().optional().describe('El archivo PNG o JPEG en base64'),
				width: z.number().int().min(1).max(H).optional().describe('ancho final en px'),
				height: z.number().int().min(1).max(H).optional().describe('alto final en px'),
				fit: z.enum([...FITS, 'stretch']).default('contain'),
				background: Color.default('#000000').describe('solo 1.x'),
				frames: z.number().int().min(1).max(64).default(1).describe('solo 2: fotogramas apilados en vertical'),
			},
			annotations: { ...write, idempotentHint: true, openWorldHint: true },
		},
		({ deviceId, assetId, url, base64, width, height, fit, background, frames }) =>
			run(async (): Promise<unknown> => {
				if ((await protocolOf(deviceId)) === 2) {
					if (!assetId) throw Unprocessable('invalid_input', 'Falta assetId: el nombre con el que usarás la imagen')
					const v2fit = fit === 'fill' ? 'stretch' : fit
					return uploadV2(deviceId, assetId, url, base64, { w: width, h: height, fit: v2fit, frames })
				}
				if (width === undefined || height === undefined)
					throw Unprocessable('invalid_input', 'En una pantalla 1.x hacen falta width y height')
				if (!fitsCanvas(width, height))
					throw Unprocessable('invalid_size', `${width}×${height} no cabe en el lienzo: ${W}×${H} o ${H}×${W}`)
				const display = await findV1(s.repo, actor, deviceId)
				const file = await sourceFile(url, base64)
				const img = toDisplayImage(file, width, height, fit === 'stretch' ? 'fill' : fit, background)
				const ref = await storeImage(c.redis, display.id, img)
				const element = { type: 'image', x: 0, y: 0, w: width, h: height, encoding: img.encoding, data: ref }
				return { ref, element, bytes: img.data.length }
			}),
	)
	// ---------- MetaDisplay 2 (guía: guide-v2.ts) ----------

	server.registerTool(
		'validate_template_v2',
		{
			title: 'Validar plantilla (MetaDisplay 2)',
			description:
				'Valida una plantilla contra los assets y la placa de la pantalla, sin guardar. Devuelve { ok, issues: [{ path, code, message, hint }], stats? }. Formato: get_display_guide.',
			inputSchema: { deviceId: HardwareId, template: Json },
			annotations: read,
		},
		({ deviceId, template }) => run(() => s.v2.validate.execute(actor, deviceId, template)),
	)
	server.registerTool(
		'set_template_v2',
		{
			title: 'Guardar plantilla (MetaDisplay 2)',
			description:
				'Valida, guarda y activa una plantilla; la pantalla conectada la recibe al momento. En horizontal (screen.rot 90) salvo que el usuario pida otra cosa; si es grande, mira antes get_display.info (limits.tpl, mem). Los assets que use deben estar subidos antes (upload_asset_v2). No mandes version ni rev. Si no es válida devuelve invalid_template con issues. Formato y ejemplo: get_display_guide.',
			inputSchema: { deviceId: HardwareId, template: Json },
			annotations: { ...write, idempotentHint: true },
		},
		({ deviceId, template }) => run(() => saveV2(deviceId, template)),
	)
	server.registerTool(
		'upload_asset_v2',
		{
			title: 'Subir imagen (MetaDisplay 2)',
			description: `Convierte un PNG o JPEG en el asset assetId de la pantalla (lo sustituye si existe). Pasa exactamente uno de url (https pública, ≤ ${MB(MAX_SOURCE_BYTES)}) o base64. Sin w/h conserva el tamaño (si no cabe, lo reduce); fit dice cómo encajarla en w×h; frames = fotogramas apilados en vertical. La transparencia se conserva. Úsalo en la plantilla como { "type": "image", "asset": assetId, "x": 0, "y": 0 }.`,
			inputSchema: {
				deviceId: HardwareId,
				assetId: z.string().describe('a-z, 0-9, - y _ (máx. 24)'),
				url: z.url().optional(),
				base64: z.string().optional().describe('El archivo PNG o JPEG en base64, con o sin prefijo data:'),
				w: z.number().int().min(1).max(H).optional(),
				h: z.number().int().min(1).max(H).optional(),
				fit: z.enum(['contain', 'cover', 'stretch']).default('contain'),
				frames: z.number().int().min(1).max(64).default(1),
			},
			annotations: { ...write, idempotentHint: true, openWorldHint: true },
		},
		({ deviceId, assetId, url, base64, ...opts }) => run(() => uploadV2(deviceId, assetId, url, base64, opts)),
	)
	server.registerTool(
		'delete_asset_v2',
		{
			title: 'Borrar imagen (MetaDisplay 2)',
			description: 'Borra una imagen de la pantalla. Si la plantilla activa la usa, ese elemento deja de dibujarse.',
			inputSchema: { deviceId: HardwareId, assetId: z.string() },
			annotations: { ...write, destructiveHint: true, idempotentHint: true },
		},
		({ deviceId, assetId }) =>
			run(async () => {
				await s.v2.deleteAsset.execute(actor, deviceId, assetId)
				return { ok: true }
			}),
	)
	server.registerTool(
		'set_enabled',
		{
			title: 'Activar o desactivar (MetaDisplay 2)',
			description:
				'Desactiva o reactiva una plantilla guardada (kind "template") o una imagen (kind "asset") sin borrarla. Una plantilla desactivada no se puede enviar; una imagen desactivada no va a la placa ni ocupa su cuota. No se puede desactivar la plantilla activa ni una imagen que ella use.',
			inputSchema: { deviceId: HardwareId, kind: z.enum(['template', 'asset']), id: z.string(), enabled: z.boolean() },
			annotations: { ...write, idempotentHint: true },
		},
		({ deviceId, kind, id, enabled }) =>
			run(async () =>
				kind === 'template'
					? s.v2.setTemplateEnabled.execute(actor, deviceId, id, enabled)
					: s.v2.updateAsset.execute(actor, deviceId, id, { enabled }),
			),
	)
	server.registerTool(
		'set_vars',
		{
			title: 'Cambiar variables (MetaDisplay 2)',
			description:
				'Manda datos a la plantilla ({ "ventas": 42 }): la pantalla repinta al momento. Mezcla por defecto; replace:true sustituye todas. null devuelve una variable a su valor inicial. Texto ≤ 200 bytes; números, textos o booleanos, y un arreglo de números para una lista declarada en la plantilla. Las constantes de la pantalla mandan sobre estas variables.',
			inputSchema: { deviceId: HardwareId, vars: Json, replace: z.boolean().default(false) },
			annotations: { ...write, idempotentHint: true },
		},
		({ deviceId, vars, replace }) =>
			run(() => s.v2.setVars.execute(actor, deviceId, vars, replace ? 'replace' : 'merge')),
	)
	server.registerTool(
		'send_event',
		{
			title: 'Enviar evento (MetaDisplay 2)',
			description:
				'Dispara las reglas { "on": "event", "name": … } de la plantilla; v = variables a aplicar antes (no se guardan en el servidor). No se encola: sin conexión → 409 device_offline.',
			inputSchema: { deviceId: HardwareId, name: z.string(), v: Json.optional() },
			annotations: write,
		},
		({ deviceId, name, v }) =>
			run(async () => {
				await s.v2.sendEvent.execute(actor, deviceId, { name, v })
				return { ok: true }
			}),
	)
	server.registerTool(
		'preview_display',
		{
			title: 'Vista previa (MetaDisplay 2)',
			description:
				'Dibuja sin placa y devuelve la IMAGEN (PNG): la plantilla dada o la activa, con los assets y vars de la pantalla y tus vars encima (no guarda nada). t = ms desde la carga (para animaciones y timers); rot gira; scale amplía. Los botones y eventos no se simulan: prueba sus efectos cambiando vars. La hora ($hh…) sale en UTC.',
			inputSchema: {
				deviceId: HardwareId,
				template: Json.optional(),
				vars: Json.optional(),
				t: z.number().int().min(0).max(86_400_000).optional(),
				rot: z.literal([0, 90, 180, 270]).optional(),
				scale: z.number().int().min(1).max(4).default(2),
			},
			annotations: read,
		},
		({ deviceId, ...body }) =>
			run(
				() => s.v2.preview.execute(actor, deviceId, body),
				(png) => ({
					content: [
						{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
						// ancho y alto en la cabecera IHDR
						{
							type: 'text',
							text: `PNG ${png.readUInt32BE(16)}×${png.readUInt32BE(20)} (escala ${body.scale}; las coordenadas de la plantilla van sin escalar)`,
						},
					],
				}),
			),
	)
	server.registerTool(
		'manage_webhooks',
		{
			title: 'Webhooks de la pantalla (MetaDisplay 2)',
			description:
				'Alias simple de manage_actions (prefiere esa: admite métodos, cabeceras, autenticación con token y alertas). Sin hooks: lista los webhooks. Con hooks: SUSTITUYE la lista ([] los borra); como mucho 5, https pública en el puerto 443. El secret de uno nuevo solo se ve en esta respuesta. Cuando la pantalla hace `send` con ese nombre, el servidor hace POST firmado (X-MD-Signature); si responde {"vars":{…}} se aplican a la pantalla.',
			inputSchema: {
				deviceId: HardwareId,
				hooks: z.array(z.object({ event: z.string(), url: z.string() })).optional(),
			},
			annotations: { ...write, destructiveHint: true, idempotentHint: true, openWorldHint: true },
		},
		({ deviceId, hooks }) =>
			run(() => (hooks ? s.v2.putHooks.execute(actor, deviceId, hooks) : s.v2.listHooks.execute(actor, deviceId))),
	)

	server.registerTool(
		'manage_actions',
		{
			title: 'Acciones HTTP de la pantalla (MetaDisplay 2)',
			description: [
				`Sin actions: lista las acciones HTTP (y, con test = id de una, envía un evento de muestra y devuelve el resultado). Con actions: SUSTITUYE la lista entera ([] las borra); como mucho ${MAX_ACTIONS}.`,
				'Una acción lleva un evento de la placa (`on`: el nombre de un `send` de la plantilla, "alert:<code>" o "alert:*") a una petición HTTPS del servidor: { on, name, method GET|POST|PUT|PATCH|DELETE, url, query?, headers?, body?: { type json|form|none, content }, auth: { type none } | { type bearer, secret } | { type header, name, secret }, sign?, applyResponseVars?, enabled? }.',
				'En url, query, headers y body valen {{data.x}} (los datos del evento), {{name}}, {{display}} y {{ts}}. https pública en el puerto 443, sin redirecciones, 5 s, respuesta ≤ 4 KB.',
				'El secret de auth se manda solo al guardar y nunca se devuelve (hasSecret); en un PUT posterior, sin secret se conserva el anterior (pasa el id de la acción). Con sign: true el servidor añade X-MD-Signature y el signSecret de una nueva solo se ve en esa respuesta.',
				'Con applyResponseVars: true, una respuesta {"vars":{…}} se aplica a la pantalla.',
				'Ej.: { "deviceId": "md-34B7DA01ABCD", "actions": [{ "on": "alert:low_signal", "name": "Avisar", "method": "POST", "url": "https://api.ejemplo.com/avisos/{{data.rssi}}", "auth": { "type": "bearer", "secret": "TOKEN" }, "body": { "type": "json", "content": { "texto": "{{data.msg}}" } } }] }',
			].join(' '),
			inputSchema: {
				deviceId: HardwareId,
				actions: z.array(ActionRuleInput).max(MAX_ACTIONS).optional(),
				test: z.string().optional().describe('id de la acción a probar (sin actions)'),
			},
			annotations: { ...write, destructiveHint: true, idempotentHint: true, openWorldHint: true },
		},
		({ deviceId, actions, test }) =>
			run((): Promise<unknown> =>
				actions
					? s.v2.putActions.execute(actor, deviceId, actions)
					: test
						? s.v2.testAction.execute(actor, deviceId, test)
						: s.v2.listActions.execute(actor, deviceId),
			),
	)
	server.registerTool(
		'press_button',
		{
			title: 'Pulsar un botón (MetaDisplay 2)',
			description:
				'Simula una pulsación del botón físico (0 = BOOT) como si la hicieran con el dedo: dispara las reglas btn0.short / btn0.long de la plantilla. Solo firmware 2.4 (si no, unsupported_by_device); sin conexión → 409 offline; como mucho 10 por segundo. Sirve para probar los botones de una plantilla.',
			inputSchema: {
				deviceId: HardwareId,
				button: z.number().int().min(0).max(15).default(0),
				press: z.enum(['short', 'long']),
			},
			annotations: write,
		},
		({ deviceId, button, press }) =>
			run(async () => {
				await s.v2.press.execute(actor, deviceId, { button, press })
				return { ok: true }
			}),
	)
	server.registerTool(
		'get_template_docs',
		{
			title: 'Documentación de la plantilla (MetaDisplay 2)',
			description:
				'Cómo se usa la plantilla activa, para ti y para el usuario. Sin templateId: el resumen derivado de la plantilla activa { title, short, instructions?, vars (con un ejemplo listo para mandar con set_vars), lists, listens (eventos que acepta: send_event), sends, buttons, presets, brightness } . Con templateId: las instrucciones largas (Markdown) de esa plantilla. Léela antes de manejar una plantilla que no hiciste tú.',
			inputSchema: { deviceId: HardwareId, templateId: TemplateId.optional() },
			annotations: read,
		},
		({ deviceId, templateId }) =>
			run((): Promise<unknown> =>
				templateId ? s.v2.getTemplateDocs.execute(actor, deviceId, templateId) : s.v2.getDocs.execute(actor, deviceId),
			),
	)
	server.registerTool(
		'set_template_docs',
		{
			title: 'Escribir la documentación de la plantilla (MetaDisplay 2)',
			description:
				'Guarda las instrucciones largas (Markdown, ≤ 16 KB; "" las quita) de una plantilla: qué hace, qué variables y eventos acepta y con qué valores, qué botones tiene, ejemplos de set_vars y send_event. Van ligadas al id de la plantilla (no a su versión) y nunca se envían a la placa. La descripción corta es ui.desc (≤ 160 caracteres) de la propia plantilla. Por defecto, la plantilla activa. Escríbelas siempre que crees una plantilla con variables o eventos.',
			inputSchema: { deviceId: HardwareId, instructions: z.string().max(16_384), templateId: TemplateId.optional() },
			annotations: { ...write, idempotentHint: true },
		},
		({ deviceId, instructions, templateId }) =>
			run(async () => {
				const d = await findV2(s.repo, actor, deviceId)
				return s.v2.putTemplateDocs.execute(actor, deviceId, templateId ?? d.activeTemplateId, { instructions })
			}),
	)

	server.registerTool(
		'edit_template',
		{
			title: 'Editar la plantilla por partes (MetaDisplay 2)',
			description: [
				'Cambia la plantilla activa (o templateId) sin reenviarla entera. ops = JSON Patch: { "op": "add"|"replace"|"remove"|"move", "path", "value"?, "from"? }.',
				'En las rutas, una capa o un elemento se nombra por su id o por su índice; «-» es el final. add en un arreglo inserta ANTES de esa posición.',
				'Ej.: {"op":"add","path":"/layers/-","value":{capa}} · {"op":"replace","path":"/layers/fondo/items/0/fill","value":"#112233"} · {"op":"remove","path":"/layers/pajaro"} · {"op":"move","from":"/layers/hud","path":"/layers/0"} (orden) · {"op":"add","path":"/vars/vel","value":3} · {"op":"add","path":"/rules/-","value":{regla}}; igual con /functions/nombre, /defs/nombre, /lists/nombre.',
				'Se valida el resultado entero y se guarda todo o nada (issues con la ruta). Si es la activa, la placa la recibe al momento; otra guardada se guarda sin activarla.',
			].join(' '),
			inputSchema: {
				deviceId: HardwareId,
				ops: z.array(EditOp).min(1).max(MAX_EDIT_OPS),
				templateId: TemplateId.optional(),
			},
			annotations: { ...write, destructiveHint: true },
		},
		({ deviceId, ops, templateId }) => run(() => s.v2.editTemplate.execute(actor, deviceId, ops, templateId)),
	)
	server.registerTool(
		'get_display_state',
		{
			title: 'Estado en vivo (MetaDisplay 2)',
			description:
				'Lo que la placa tiene ahora: { online, state: { tpl, vars, lists, z, rot, brightness, fps, errors, uptime } | null, at }. Pide uno nuevo y espera un momento; si está desconectada devuelve el último conocido (mira at). Solo placas con firmware 2.1.',
			inputSchema: { deviceId: HardwareId },
			annotations: read,
		},
		({ deviceId }) => run(() => s.v2.getState.execute(actor, deviceId, 2000)),
	)
	server.registerTool(
		'set_display_constants',
		{
			title: 'Constantes de la pantalla (MetaDisplay 2)',
			description:
				'Valores propios de ESA pantalla (nombre del sitio, número de mesa…): el servidor los mezcla en las variables que envía y ni set_vars ni su borrado los tocan. SUSTITUYE el juego entero ({} las quita); las actuales salen en get_display.constants. Máx. 32; nombres como las variables. En la plantilla declara cada una en vars con un valor por defecto.',
			inputSchema: { deviceId: HardwareId, constants: Json },
			annotations: { ...write, idempotentHint: true },
		},
		({ deviceId, constants }) => run(() => s.v2.putConstants.execute(actor, deviceId, constants)),
	)
	server.registerTool(
		'get_display_asset',
		{
			title: 'Ver imagen subida (MetaDisplay 2)',
			description:
				'Devuelve la IMAGEN (PNG con su transparencia) de un asset tal como la dibujará la pantalla; los fotogramas van apilados en vertical y las pequeñas salen ampliadas. Los ids están en get_display.assets.',
			inputSchema: { deviceId: HardwareId, assetId: z.string() },
			annotations: read,
		},
		({ deviceId, assetId }) =>
			run(
				async () => ({
					meta: await s.v2.getAsset.execute(actor, deviceId, assetId),
					png: await s.v2.previewAsset.execute(actor, deviceId, assetId, true),
				}),
				({ meta: { id, w, h, n }, png }) => ({
					content: [
						{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
						{
							type: 'text',
							text: `${id}: ${w}×${h}, ${n} fotograma(s); la imagen mide ${png.readUInt32BE(16)}×${png.readUInt32BE(20)}`,
						},
					],
				}),
			),
	)
	server.registerTool(
		'create_display_token',
		{
			title: 'Crear token de conexión de una pantalla',
			description:
				'Crea el token que se configura en la placa para que se conecte: solo display:connect, ligado a esa pantalla, sin caducidad. El valor (token) se devuelve UNA sola vez: entrégaselo al usuario. Úsalo solo si lo pide. Máximo 10 por hora; se revocan en la web (Tokens). Queda auditado.',
			inputSchema: { deviceId: HardwareId },
			annotations: write,
		},
		({ deviceId }) => run(() => s.createToken.execute(actor, deviceId)),
	)

	// ---------- Skills ----------

	server.registerTool(
		'list_skills',
		{
			title: 'Listar skills',
			description: 'Las skills (guías por tema, en español) para diseñar y manejar las pantallas.',
			annotations: read,
		},
		() => ok(SKILLS),
	)
	server.registerTool(
		'get_skill',
		{
			title: 'Leer una skill',
			description: 'El Markdown de una skill. Léela antes de hacer lo que describe.',
			inputSchema: { name: z.enum(SKILL_NAMES) },
			annotations: read,
		},
		({ name }) => ({ content: [{ type: 'text', text: skillText(name) }] }),
	)
	for (const { name, title, description } of SKILLS) {
		server.registerPrompt(name, { title, description }, () => ({
			messages: [{ role: 'user', content: { type: 'text', text: skillText(name) } }],
		}))
		server.registerResource(
			`skill-${name}`,
			skillUri(name),
			{ title, description, mimeType: 'text/markdown' },
			(uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: skillText(name) }] }),
		)
	}

	// Contrato MetaDisplay (docs/metadisplay/README.md): el mismo JSON que GET /api/v1/contract/*.
	const origin = c.env.PUBLIC_URL!
	server.registerTool(
		'get_display_contract',
		{
			title: 'Contrato de las pantallas',
			description:
				'Contrato MetaDisplay. mdp2 (por defecto): el contrato 2 en Markdown. template-schema y messages-schema: JSON Schema de la plantilla y de los mensajes WSS. asyncapi y openapi: el contrato 1.x, histórico. Para escribir plantillas basta get_display_guide.',
			inputSchema: {
				part: z.enum(['mdp2', 'template-schema', 'messages-schema', 'asyncapi', 'openapi']).default('mdp2'),
			},
			annotations: read,
		},
		({ part }) => {
			const file = part === 'mdp2' ? 'mdp2.md' : part.replace('-schema', '.schema.json')
			const text =
				contractV2(file)?.text ??
				contractJson(`${part}.json` as 'asyncapi.json', origin, c.env.DISPLAY_MAX_TEMPLATE_BYTES)
			return { content: [{ type: 'text', text }] }
		},
	)
	for (const file of CONTRACT_V2_FILES)
		server.registerResource(
			`contrato-v2-${file}`,
			`atekos://contract/v2/${file}`,
			{ title: `Contrato MetaDisplay 2 (${file})`, mimeType: contractV2(file)!.mimeType },
			(uri) => {
				const { text, mimeType } = contractV2(file)!
				return { contents: [{ uri: uri.href, mimeType, text }] }
			},
		)
	for (const file of CONTRACT_FILES)
		server.registerResource(
			`contrato-${file}`,
			`atekos://contract/${file}`,
			{
				title: `Contrato MetaDisplay 1.x, histórico (${file})`,
				description: file.startsWith('async') ? 'Protocolo WSS /ws/device' : 'REST /api/v1/displays',
				mimeType: 'application/json',
			},
			(uri) => ({
				contents: [
					{
						uri: uri.href,
						mimeType: 'application/json',
						text: contractJson(file, origin, c.env.DISPLAY_MAX_TEMPLATE_BYTES),
					},
				],
			}),
		)

	return server
}
