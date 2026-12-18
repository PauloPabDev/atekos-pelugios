// Las ocho herramientas de Atekos (docs/MCP.md): lo que un cliente quiere hacer con su pantalla, sin saber de
// plantillas ni de protocolos. Valen igual para las pantallas propias y para las que le comparten: todo pasa por la
// puerta de lo compartido, que mira el permiso en cada llamada. Las herramientas de siempre siguen ahí, como avanzadas.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import {
	automationKit,
	LINK_KINDS,
	LinkKind,
	Permission,
	InviteInput,
	SharedMessageInput,
	sceneInputs,
} from '@atekos/shared'
import type { TemplateV2 } from '@atekos/shared/v2'
import type { Container } from '../container'
import type { Actor } from '../modules/devices/domain/policy'
import { AppError, BadRequest, Forbidden, NotFound, Unauthorized } from '../shared/errors'

type Run = <T>(fn: () => Promise<T>, done?: (v: T) => CallToolResult) => Promise<CallToolResult>

const Ref = z
	.string()
	.min(1)
	.max(64)
	.describe('La pantalla: su id (de mis_pantallas). En las tuyas vale también el md-…')
const read = { readOnlyHint: true, openWorldHint: false }
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
const text = (t: string): CallToolResult => ({ content: [{ type: 'text', text: t }] })

export const SIMPLE_TOOLS = [
	'instrucciones',
	'mis_pantallas',
	'poner_escena',
	'mandar_datos',
	'mandar_evento',
	'compartir',
	'enlazar',
	'automatizar',
] as const

export const SIMPLE_INSTRUCTIONS = `Atekos: pantallas pequeñas que el usuario tiene en casa o en su negocio.

Empieza siempre por estas ocho herramientas:
- instrucciones: esta guía, más larga.
- mis_pantallas: las suyas y las que le comparten. Con pantalla: qué muestra ahora, sus datos y lo que se le puede mandar.
- poner_escena: cambia lo que muestra (una escena guardada, una de la biblioteca o la de un enlace).
- mandar_datos: cambia un texto, un número o un color de la escena (solo las claves que mandes).
- mandar_evento: dispara algo en la pantalla (una animación, un aviso).
- compartir: invitar a alguien a una pantalla tuya, cambiar sus permisos, quitarlo o pausar; aceptar o dejar una ajena.
- enlazar: conectar 2 a 5 pantallas (mensaje, latido, pelota, chat o sincronizar).
- automatizar: cómo mandarle datos desde n8n, un script u otra IA.

Una «escena» es lo que muestra la pantalla (en las herramientas avanzadas se llama plantilla).
Diseñar una escena nueva es avanzado: lee get_display_guide y las skills, y usa set_template_v2.
Nunca pidas ni escribas tokens en el chat: los crea el usuario en la web (Automatizar) y los guarda él.`

const GUIDE = `# Atekos, en corto

Una pantalla muestra una **escena**. La escena tiene **datos** (textos, números, colores) que cambias sin tocar la escena, y **eventos** que la hacen reaccionar.

## Lo de cada día
1. \`mis_pantallas\` para ver qué hay. Usa el \`id\` que devuelve en todo lo demás.
2. \`mis_pantallas\` con \`pantalla\` para ver la escena activa, sus \`vars\` y los \`events\` que escucha.
3. \`mandar_datos\` con las claves de \`vars\` que quieras cambiar. \`mandar_evento\` con uno de \`events\`.
4. \`poner_escena\` para cambiar de escena: \`escena\` (una de \`escenas\`), \`biblioteca\` (id de la biblioteca) o \`enlace\`.

## Pantallas de otros
Si alguien te comparte una pantalla, aparece en \`compartidas\` con tus permisos:
- **mensajes**: \`mandar_evento\` sin datos.
- **datos**: \`mandar_datos\` (solo combinar, nunca reemplazar) y eventos con datos.
- **plantillas**: \`poner_escena\`.
Las invitaciones pendientes salen en \`invitaciones\`: \`compartir\` con \`accion: "aceptar"\`.
Para compartir una tuya: \`compartir\` con \`accion: "invitar"\`, \`usuario\` y \`permisos\`.

## Enlaces entre pantallas
\`enlazar\` con \`accion: "crear"\`, un \`nombre\`, un \`tipo\` y 2 a 5 \`pantallas\` (tuyas o compartidas contigo con «mensajes»):
- **mensaje**: el botón manda un texto a las demás.
- **latido**: el botón hace latir un corazón en las demás.
- **pelota**: una pelota que va de pantalla en pantalla.
- **chat**: las cuatro últimas líneas, en todas (necesita «datos»).
- **sincronizar**: lo que cambia en una, cambia en las demás (necesita «datos»).
Se pone sola la escena del enlace en tus pantallas; en las ajenas la pone su dueño (o tú, si tienes «plantillas»).
Como mucho 30 envíos por minuto por enlace.

## Automatizar
\`automatizar\` devuelve la URL, un curl, un flujo de n8n para importar y unas instrucciones para otra IA.
El token se crea en la web, en la pantalla → Automatizar, y se ve una sola vez. Solo vale para esa pantalla y para mandar datos o eventos.
No lo pidas ni lo pegues en un chat: en n8n va en una credencial Header Auth; en un script, en la variable ATEKOS_TOKEN.

## Errores
- 404: esa pantalla no existe o ya no está a tu alcance (te quitaron o pausaron el acceso).
- 403: no tienes ese permiso.
- 409 device_offline: la pantalla está apagada o sin red; los datos se guardan y llegan al volver.`

export function registerSimpleTools(
	server: McpServer,
	c: Container,
	actor: Extract<Actor, { kind: 'token' }>,
	run: Run,
) {
	const sh = c.sharing
	const me = actor.userId
	// lo mismo que pide la lista de pantallas: una app conectada con permiso de escritura en pantallas
	const need = () => {
		if (!actor.scopes.includes('displays:write')) throw Unauthorized('Requiere displays:write')
	}
	const owned = async (ref: string) => {
		const g = await sh.resolve(me, ref)
		if (!g.isOwner) throw Forbidden()
		return g.d
	}

	server.registerTool(
		'instrucciones',
		{
			title: 'Instrucciones',
			description:
				'Cómo se usa Atekos con estas ocho herramientas: escenas, datos, eventos, compartir, enlaces y automatizar. Léela una vez.',
			annotations: read,
		},
		() => Promise.resolve(text(GUIDE)),
	)

	server.registerTool(
		'mis_pantallas',
		{
			title: 'Mis pantallas',
			description:
				'Sin pantalla: las tuyas (propias), las que te comparten (compartidas, con tus permisos) e invitaciones pendientes. Con pantalla: la escena activa, las escenas guardadas, sus datos (vars), los eventos que escucha, tus permisos y lo último que pasó.',
			inputSchema: { pantalla: Ref.optional() },
			annotations: read,
		},
		({ pantalla }) =>
			run(async () => {
				need()
				if (!pantalla) {
					const [mine, shared] = await Promise.all([c.displays.list.execute(actor), sh.list(me)])
					return {
						propias: mine.map((d) => ({
							id: d.id,
							deviceId: d.deviceId,
							nombre: d.name,
							escena: d.activeTemplateId,
							online: d.online,
						})),
						compartidas: shared.displays.map((d) => ({
							id: d.id,
							nombre: d.name,
							dueño: d.owner,
							permisos: d.permissions,
							pausada: d.paused,
						})),
						invitaciones: shared.invitations.map((d) => ({
							id: d.id,
							nombre: d.name,
							dueño: d.owner,
							permisos: d.permissions,
						})),
					}
				}
				const { d } = await sh.resolve(me, pantalla)
				const v = await sh.view(me, d.id)
				const { events } = sceneInputs(v.template as TemplateV2)
				return {
					id: v.id,
					deviceId: v.isOwner ? d.hardwareId : undefined,
					nombre: v.name,
					dueño: v.owner,
					tuya: v.isOwner,
					online: v.online,
					permisos: v.permissions,
					escena: v.template.id,
					escenas: v.templates.filter((t) => t.enabled).map((t) => t.id),
					vars: v.vars,
					events,
					actividad: v.activity.slice(0, 5),
				}
			}),
	)

	server.registerTool(
		'poner_escena',
		{
			title: 'Poner escena',
			description:
				'Cambia lo que muestra la pantalla. Pasa una sola de: escena (id de una escena guardada en esa pantalla, ver mis_pantallas), biblioteca (id de una escena de tu biblioteca) o enlace (la escena de un tipo de enlace). En una compartida necesitas el permiso «plantillas».',
			inputSchema: {
				pantalla: Ref,
				escena: z.string().min(1).max(40).optional(),
				biblioteca: z.uuid().optional(),
				enlace: LinkKind.optional(),
			},
			annotations: write,
		},
		({ pantalla, escena, biblioteca, enlace }) =>
			run(async () => {
				need()
				if ([escena, biblioteca, enlace].filter((x) => x !== undefined).length !== 1)
					throw BadRequest('Pasa una sola de: escena, biblioteca o enlace')
				const { d } = await sh.resolve(me, pantalla)
				if (enlace) return sh.linkScene(me, d.id, enlace)
				await sh.setTemplate(me, d.id, escena ? { templateId: escena } : { libraryId: biblioteca! })
				return { ok: true }
			}),
	)

	server.registerTool(
		'mandar_datos',
		{
			title: 'Mandar datos',
			description:
				'Cambia datos de la escena activa: { "mensaje": "Hola", "ventas": 12 }. Solo cambian las claves que mandes. reemplazar: true borra las demás (solo en las tuyas). En una compartida necesitas «datos».',
			inputSchema: {
				pantalla: Ref,
				datos: z.record(z.string(), z.unknown()),
				reemplazar: z.boolean().default(false),
			},
			annotations: { ...write, idempotentHint: true },
		},
		({ pantalla, datos, reemplazar }) =>
			run(async () => {
				need()
				const { d } = await sh.resolve(me, pantalla)
				await sh.act(me, d.id, { vars: datos, mode: reemplazar ? 'replace' : 'merge' })
				return { ok: true }
			}),
	)

	server.registerTool(
		'mandar_evento',
		{
			title: 'Mandar evento',
			description:
				'Dispara un evento que la escena escucha (mis_pantallas con pantalla lo dice en events), con datos opcionales que se ven solo en ese momento. En una compartida necesitas «mensajes», y «datos» si mandas datos.',
			inputSchema: {
				pantalla: Ref,
				nombre: z.string().min(1).max(32),
				datos: z.record(z.string(), z.unknown()).optional(),
			},
			annotations: write,
		},
		({ pantalla, nombre, datos }) =>
			run(async () => {
				need()
				const { d } = await sh.resolve(me, pantalla)
				await sh.act(me, d.id, { event: SharedMessageInput.parse({ name: nombre, v: datos }) })
				return { ok: true }
			}),
	)

	server.registerTool(
		'compartir',
		{
			title: 'Compartir',
			description: [
				'Con una pantalla tuya: ver (quién tiene acceso y qué hizo), invitar (usuario y permisos), permisos (cambiar los de usuario), quitar (a usuario), pausar o reanudar (el acceso de todos).',
				'Con una ajena: aceptar (una invitación de mis_pantallas.invitaciones) o salir.',
				'Permisos: mensajes (mandar eventos), datos (cambiar datos), plantillas (cambiar la escena).',
			].join(' '),
			inputSchema: {
				pantalla: Ref,
				accion: z.enum(['ver', 'invitar', 'permisos', 'quitar', 'pausar', 'reanudar', 'aceptar', 'salir']),
				usuario: InviteInput.shape.username.optional(),
				permisos: z.array(Permission).min(1).max(3).optional(),
			},
			annotations: write,
		},
		({ pantalla, accion, usuario, permisos }) =>
			run(async (): Promise<unknown> => {
				need()
				if (accion === 'aceptar' || accion === 'salir') {
					const id = z.uuid().safeParse(pantalla)
					if (!id.success) throw NotFound('Pantalla')
					if (accion === 'aceptar') await sh.accept(me, id.data)
					else await sh.leave(me, id.data)
					return { ok: true }
				}
				const d = await owned(pantalla)
				if (accion === 'ver') return sh.members(me, d.hardwareId)
				if (accion === 'pausar' || accion === 'reanudar') {
					await sh.pause(me, d.hardwareId, accion === 'pausar')
					return { ok: true }
				}
				if (!usuario) throw BadRequest('Falta usuario')
				if (accion === 'invitar') {
					await sh.invite(me, d.hardwareId, { username: usuario, permissions: permisos ?? ['mensajes'], link: false })
					return { ok: true, nota: `${usuario} lo verá en sus invitaciones y tiene que aceptarla` }
				}
				const guest = (await sh.members(me, d.hardwareId)).members.find((x) => x.username === usuario)
				if (!guest) throw NotFound('Invitado')
				if (accion === 'quitar') await sh.remove(me, d.hardwareId, guest.userId)
				else {
					if (!permisos) throw BadRequest('Faltan permisos')
					await sh.setPermissions(me, d.hardwareId, guest.userId, permisos)
				}
				return { ok: true }
			}),
	)

	server.registerTool(
		'enlazar',
		{
			title: 'Enlazar pantallas',
			description: [
				'Conecta de 2 a 5 pantallas (tuyas o compartidas contigo con «mensajes») para que se manden cosas entre ellas.',
				`tipo: ${Object.keys(LINK_KINDS).join(', ')} (chat y sincronizar necesitan también «datos»).`,
				'acciones: ver (tus enlaces), crear (nombre, tipo, pantallas; pone la escena del enlace en las tuyas), cambiar (enlace y nombre, pausado o pantallas), borrar (enlace; si no es tuyo, solo saca tus pantallas).',
			].join(' '),
			inputSchema: {
				accion: z.enum(['ver', 'crear', 'cambiar', 'borrar']),
				enlace: z.uuid().optional().describe('id del enlace (de ver)'),
				nombre: z.string().trim().min(1).max(60).optional(),
				tipo: LinkKind.optional(),
				pantallas: z.array(Ref).min(2).max(5).optional(),
				pausado: z.boolean().optional(),
			},
			annotations: write,
		},
		({ accion, enlace, nombre, tipo, pantallas, pausado }) =>
			run(async (): Promise<unknown> => {
				need()
				const links = c.links
				if (accion === 'ver') return links.list(me)
				const ids = pantallas
					? await Promise.all(pantallas.map(async (p) => (await sh.resolve(me, p)).d.id))
					: undefined
				if (accion === 'crear') {
					if (!nombre || !tipo || !ids) throw BadRequest('Faltan nombre, tipo o pantallas')
					const link = await links.create(me, { name: nombre, kind: tipo, displays: ids })
					// la escena del enlace va sola en las tuyas; en las ajenas la decide su dueño
					const escenas = await Promise.all(
						link.displays.map(async (x) => {
							if (!x.mine) return { pantalla: x.name, escena: 'la pone su dueño (poner_escena con enlace)' }
							try {
								return { pantalla: x.name, escena: (await sh.linkScene(me, x.id, tipo)).templateId }
							} catch (err) {
								return {
									pantalla: x.name,
									escena: 'no se pudo poner',
									error: err instanceof AppError ? err.code : 'internal',
								}
							}
						}),
					)
					return { ...link, escenas }
				}
				if (!enlace) throw BadRequest('Falta enlace')
				if (accion === 'borrar') {
					await links.remove(me, enlace)
					return { ok: true }
				}
				return links.patch(me, enlace, { name: nombre, paused: pausado, displays: ids })
			}),
	)

	server.registerTool(
		'automatizar',
		{
			title: 'Automatizar',
			description:
				'Cómo mandar datos o eventos a una pantalla desde n8n, un script u otra IA: URL, curl, flujo de n8n para importar e instrucciones para otra IA, con las variables y eventos de la escena activa. No crea ni devuelve tokens: el usuario lo crea en la web (pantalla → Automatizar) y lo guarda en n8n o en ATEKOS_TOKEN. Nunca le pidas el token.',
			inputSchema: { pantalla: Ref },
			annotations: read,
		},
		({ pantalla }) =>
			run(async () => {
				need()
				const baseUrl = c.env.PUBLIC_URL
				if (!baseUrl) throw new AppError(503, 'not_configured', 'Este servidor no tiene URL pública')
				const { d, isOwner } = await sh.resolve(me, pantalla)
				const v = await sh.view(me, d.id)
				const { events } = sceneInputs(v.template as TemplateV2)
				const kit = automationKit({
					baseUrl,
					display: isOwner ? d.hardwareId : d.id,
					name: v.name,
					vars: v.vars as Record<string, unknown>,
					events,
				})
				return {
					paso1: 'En la web: abre la pantalla → Automatizar → Crear token. Se ve una sola vez.',
					paso2:
						'En n8n: crea una credencial Header Auth con el nombre y la cabecera de n8nCredential, e importa n8nFlow.',
					...kit,
				}
			}),
	)
}
