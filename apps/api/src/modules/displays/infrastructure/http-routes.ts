import express, { Router, type Request, type RequestHandler } from 'express'
import { z } from 'zod'
import { ActionTestInput, EventsQuery } from '@atekos/shared/v2'
import {
	CreateDisplayInput,
	DISPLAY_COMMANDS,
	DisplayCommand,
	DisplayHardwareId,
	DisplayTemplate,
	DisplayValues,
	PatchDisplayInput,
	SharedMessageInput,
} from '@atekos/shared'
import type { Container } from '../../../container'
import { requireActor, requireUser } from '../../../shared/auth'
import { AppError, NotFound, Unprocessable } from '../../../shared/errors'
import { rateLimit } from '../../../shared/rate-limit'
import { findAdmin, findV1, findV2 } from '../application/access'

const Side = z.coerce.number().int().min(1).max(320).optional()
const AssetQuery = z.object({
	frames: z.coerce.number().int().min(1).max(64).default(1),
	fit: z.enum(['contain', 'cover', 'stretch']).default('contain'),
	w: Side,
	h: Side,
})
// El tope de entrada (§10.4) es de 2048×2048; el archivo, 8 MB.
const imageBody = express.raw({ type: 'image/*', limit: '8mb' })
// Alta: los esquemas 1.x no se tocan (los publica su contrato); `protocol` es solo de atekos.
const CreateInput = CreateDisplayInput.extend({ protocol: z.union([z.literal(1), z.literal(2)]).optional() })

// Una plantilla o unos valores inválidos → 422 con `issues` (DISENO §3), no el 400 genérico de zod.
const valid =
	<T extends z.ZodType>(schema: T, code: string, message: string) =>
	(body: unknown): z.output<T> => {
		const r = schema.safeParse(body)
		if (!r.success) throw Unprocessable(code, message, r.error.issues)
		return r.data
	}
const template = valid(DisplayTemplate, 'invalid_template', 'Plantilla inválida')
const values = valid(DisplayValues, 'invalid_data', 'Datos inválidos')

// `md-` + 12 hex, normalizado; cualquier otra cosa es una pantalla que no existe.
const hardwareId = (req: Request<{ deviceId: string }>) => {
	const r = DisplayHardwareId.safeParse(req.params.deviceId)
	if (!r.success) throw NotFound('Pantalla')
	return r.data
}

// Tabla de DISENO §3. «admin» = requireActor + canAdminDisplay en el caso de uso; «sesión» = requireUser.
export function displayRoutes(c: Container) {
	const r = Router()
	const d = c.displays

	// Las rutas compartidas se reparten según el protocolo de la pantalla (ajena o inexistente → 404).
	const protocolOf = async (req: Request<{ deviceId: string }>) =>
		(await findAdmin(d.repo, requireActor(req.actor), hardwareId(req))).protocol

	r.get('/', async (req, res) => {
		res.json(await d.list.execute(requireActor(req.actor)))
	})

	r.post('/', async (req, res) => {
		const actor = requireUser(req.actor)
		res.status(201).json(await d.create.execute(actor, CreateInput.parse(req.body)))
	})

	r.get('/:deviceId', async (req, res) => {
		const get = (await protocolOf(req)) === 2 ? d.v2.get : d.get
		res.json(await get.execute(requireActor(req.actor), hardwareId(req)))
	})

	r.patch('/:deviceId', async (req, res) => {
		const actor = requireActor(req.actor)
		res.json(await d.patch.execute(actor, hardwareId(req), PatchDisplayInput.parse(req.body)))
	})

	r.delete('/:deviceId', async (req, res) => {
		const actor = requireUser(req.actor)
		await d.delete.execute(actor, hardwareId(req))
		res.status(204).end()
	})

	r.put('/:deviceId/template', async (req, res) => {
		const actor = requireActor(req.actor)
		if ((await protocolOf(req)) === 2)
			return res.json(await d.v2.putTemplate.execute(actor, hardwareId(req), req.body, req.query.activate !== 'false'))
		res.json(await d.putTemplate.execute(actor, hardwareId(req), template(req.body)))
	})

	r.get('/:deviceId/templates', async (req, res) => {
		res.json(await d.listTemplates.execute(requireActor(req.actor), hardwareId(req)))
	})

	r.get('/:deviceId/templates/:templateId', async (req, res) => {
		const actor = requireActor(req.actor)
		res.json(await d.listTemplates.one(actor, hardwareId(req), req.params.templateId))
	})

	r.get('/:deviceId/state', async (req, res) => {
		// `?wait=1`: espera la respuesta de la pantalla (la web la usa para avisar que el dato llegó)
		const wait = req.query.wait === '1' ? 2000 : 0
		res.json(await d.v2.getState.execute(requireActor(req.actor), hardwareId(req), wait))
	})
	r.get('/:deviceId/constants', async (req, res) => {
		res.json(await d.v2.getConstants.execute(requireActor(req.actor), hardwareId(req)))
	})
	r.put('/:deviceId/constants', async (req, res) => {
		res.json(await d.v2.putConstants.execute(requireActor(req.actor), hardwareId(req), req.body?.constants))
	})

	r.put('/:deviceId/templates/:templateId', async (req, res) => {
		const actor = requireActor(req.actor)
		await findV1(d.repo, actor, hardwareId(req)) // antes de validar con el esquema 1.x
		res.json(await d.putTemplateById.execute(actor, hardwareId(req), req.params.templateId, template(req.body)))
	})

	r.patch('/:deviceId/templates/:templateId', async (req, res) => {
		const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body)
		const actor = requireActor(req.actor)
		res.json(await d.v2.setTemplateEnabled.execute(actor, hardwareId(req), req.params.templateId, enabled))
	})

	r.delete('/:deviceId/templates/:templateId', async (req, res) => {
		await d.deleteTemplate.execute(requireActor(req.actor), hardwareId(req), req.params.templateId)
		res.status(204).end()
	})

	// Token por pantalla (display:vars / display:events): solo estas tres rutas, y por la puerta de lo compartido.
	const screenToken = (req: Request) => (req.actor.kind === 'token' && req.actor.displayIds?.length ? req.actor : null)
	const writeVars = async (req: Request<{ deviceId: string }>, mode: 'replace' | 'merge') => {
		const token = screenToken(req)
		if (token) {
			await c.sharing.viaToken(token, req.params.deviceId, { vars: req.body, mode })
			return { ok: true }
		}
		return d.v2.setVars.execute(requireActor(req.actor), hardwareId(req), req.body, mode)
	}

	// /data es el alias 1.x de /vars en una pantalla 2.x.
	const writeData =
		(mode: 'replace' | 'merge'): RequestHandler<{ deviceId: string }> =>
		async (req, res) => {
			if (screenToken(req)) return void res.json(await writeVars(req, mode))
			const actor = requireActor(req.actor)
			if ((await protocolOf(req)) === 2)
				return void res.json(await d.v2.setVars.execute(actor, hardwareId(req), req.body, mode))
			const v1 = mode === 'replace' ? d.putData : d.patchData
			res.json(await v1.execute(actor, hardwareId(req), values(req.body)))
		}
	r.put('/:deviceId/data', writeData('replace'))
	r.patch('/:deviceId/data', writeData('merge'))
	r.put('/:deviceId/vars', async (req, res) => {
		res.json(await writeVars(req, 'replace'))
	})
	r.patch('/:deviceId/vars', async (req, res) => {
		res.json(await writeVars(req, 'merge'))
	})

	r.get('/:deviceId/events', async (req, res) => {
		const { limit, kind } = EventsQuery.parse(req.query)
		const actor = requireActor(req.actor)
		if ((await protocolOf(req)) === 2)
			return res.json(await d.v2.listEvents.execute(actor, hardwareId(req), limit, kind))
		res.json(await d.listEvents.execute(actor, hardwareId(req), limit))
	})

	r.post('/:deviceId/events', async (req, res) => {
		const token = screenToken(req)
		if (token) await c.sharing.viaToken(token, req.params.deviceId, { event: SharedMessageInput.parse(req.body) })
		else await d.v2.sendEvent.execute(requireActor(req.actor), hardwareId(req), req.body)
		res.status(202).json({ ok: true })
	})

	r.post('/:deviceId/commands', async (req, res) => {
		const actor = requireActor(req.actor)
		const id = hardwareId(req)
		// `{op}` es un `cmd` de MDP2; `{type: 'display.*'}`, el comando 1.x (que en una 2.x se traduce).
		if (req.body?.op !== undefined) await d.v2.sendCmd.execute(actor, id, req.body)
		else {
			// trust.* y ota.install quedan fuera hasta homologar el hardware (DISENO §1).
			if (!DISPLAY_COMMANDS.includes(req.body?.type)) throw Unprocessable('command_not_allowed', 'Comando no permitido')
			await d.sendCommand.execute(actor, id, DisplayCommand.parse(req.body))
		}
		res.status(202).json({ ok: true })
	})

	r.get('/:deviceId/hooks', async (req, res) => {
		res.json(await d.v2.listHooks.execute(requireActor(req.actor), hardwareId(req)))
	})
	r.put('/:deviceId/hooks', async (req, res) => {
		res.json(await d.v2.putHooks.execute(requireActor(req.actor), hardwareId(req), req.body))
	})

	// 2.4 (§5.3): acciones HTTP. `/hooks` es el alias de los webhooks de siempre.
	r.get('/:deviceId/actions', async (req, res) => {
		res.json(await d.v2.listActions.execute(requireActor(req.actor), hardwareId(req)))
	})
	r.put('/:deviceId/actions', async (req, res) => {
		res.json(await d.v2.putActions.execute(requireActor(req.actor), hardwareId(req), req.body))
	})
	r.get('/:deviceId/actions/deliveries', async (req, res) => {
		res.json(await d.v2.listDeliveries.execute(requireActor(req.actor), hardwareId(req)))
	})
	r.post('/:deviceId/actions/:actionId/test', async (req, res) => {
		const { data } = ActionTestInput.parse(req.body ?? {})
		res.json(await d.v2.testAction.execute(requireActor(req.actor), hardwareId(req), req.params.actionId, data))
	})

	// 2.4 (§6): pulsaciones simuladas y formateo remoto
	r.post('/:deviceId/buttons', async (req, res) => {
		await d.v2.press.execute(requireActor(req.actor), hardwareId(req), req.body)
		res.status(202).json({ ok: true })
	})
	r.post('/:deviceId/reset', async (req, res) => {
		await d.v2.reset.execute(requireActor(req.actor), hardwareId(req), req.body)
		res.status(202).json({ ok: true })
	})

	// 2.4 (§9): descripciones de plantilla
	r.get('/:deviceId/docs', async (req, res) => {
		res.json(await d.v2.getDocs.execute(requireActor(req.actor), hardwareId(req)))
	})
	r.get('/:deviceId/templates/:templateId/docs', async (req, res) => {
		res.json(await d.v2.getTemplateDocs.execute(requireActor(req.actor), hardwareId(req), req.params.templateId))
	})
	r.put('/:deviceId/templates/:templateId/docs', async (req, res) => {
		res.json(
			await d.v2.putTemplateDocs.execute(requireActor(req.actor), hardwareId(req), req.params.templateId, req.body),
		)
	})

	r.post('/:deviceId/validate', async (req, res) => {
		res.json(await d.v2.validate.execute(requireActor(req.actor), hardwareId(req), req.body))
	})

	r.post('/:deviceId/preview', async (req, res) => {
		const png = await d.v2.preview.execute(requireActor(req.actor), hardwareId(req), req.body)
		res.type('png').send(png) // después de dibujar: un error no debe salir como image/png
	})

	// Antes de leer 8 MB: hay sesión o token, la pantalla es suya y 2.x, y no se pasa del ritmo.
	const beforeUpload: RequestHandler<{ deviceId: string; assetId: string }> = async (req, _res, next) => {
		await findV2(d.repo, requireActor(req.actor), hardwareId(req))
		next()
	}
	const uploadRate = rateLimit(c.redis, {
		name: 'asset-upload',
		windowSec: 60,
		max: 60, // caben las 32 imágenes de una pantalla subidas de una vez
		key: ({ actor }) => (actor.kind === 'anonymous' ? 'anon' : actor.userId),
	})
	r.put('/:deviceId/assets/:assetId', beforeUpload, uploadRate, imageBody, async (req, res) => {
		if (!Buffer.isBuffer(req.body))
			throw new AppError(415, 'unsupported_media_type', 'El cuerpo debe ser un PNG o JPEG (content-type image/*)')
		const opts = AssetQuery.parse(req.query)
		const actor = requireActor(req.actor)
		res.json(await d.v2.uploadAsset.execute(actor, hardwareId(req), String(req.params.assetId), req.body, opts))
	})
	// «Limpiar sin usar» (2.4 §8.4)
	r.delete('/:deviceId/assets', async (req, res) => {
		if (req.query.unused !== 'true') throw new AppError(400, 'bad_request', 'Falta ?unused=true')
		res.json(await d.v2.deleteUnusedAssets.execute(requireActor(req.actor), hardwareId(req)))
	})
	r.get('/:deviceId/assets', async (req, res) => {
		res.json(await d.v2.listAssets.execute(requireActor(req.actor), hardwareId(req)))
	})
	r.get('/:deviceId/assets/:assetId', async (req, res) => {
		res.json(await d.v2.getAsset.execute(requireActor(req.actor), hardwareId(req), req.params.assetId))
	})
	r.get('/:deviceId/assets/:assetId/preview.png', async (req, res) => {
		const png = await d.v2.previewAsset.execute(requireActor(req.actor), hardwareId(req), req.params.assetId)
		res.type('png').send(png)
	})
	r.patch('/:deviceId/assets/:assetId', async (req, res) => {
		const change = z.object({ enabled: z.boolean().optional(), id: z.string().optional() }).parse(req.body)
		const actor = requireActor(req.actor)
		res.json(
			await d.v2.updateAsset.execute(actor, hardwareId(req), req.params.assetId, {
				...(change.enabled !== undefined && { enabled: change.enabled }),
				...(change.id !== undefined && { id: change.id }),
			}),
		)
	})
	r.delete('/:deviceId/assets/:assetId', async (req, res) => {
		await d.v2.deleteAsset.execute(requireActor(req.actor), hardwareId(req), req.params.assetId)
		res.status(204).end()
	})

	return r
}
