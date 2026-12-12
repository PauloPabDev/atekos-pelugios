import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { EVENT_NAME } from '@atekos/shared/v2'
import type { Logger } from 'pino'
import type { RedisClientType as Redis } from 'redis'
import { z } from 'zod'
import type { makeCipher } from '../../../../shared/crypto'
import { hit } from '../../../../shared/rate-limit'
import type { Actor } from '../../../devices/domain/policy'
import type {
	DeviceEvent,
	DisplayEventHooks,
	DisplayRecord,
	DisplayWebhookRepository,
	WebhookSender,
} from '../../domain/ports'
import { findV2, type DisplayDeps } from '../access'
import { invalid, issue } from './issues'
import type { SetVars } from './vars'

const MAX_HOOKS = 5
const PER_DISPLAY_PER_MIN = 30
const PER_USER_PER_MIN = 60
const IN_FLIGHT = 2 // por usuario
const MAX_QUEUE = 20 // eventos esperando, por usuario
const MAX_FAILURES = 5
const OPEN_SEC = 300

type Deps = Pick<DisplayDeps, 'repo'> & {
	webhooks: DisplayWebhookRepository
	sender: WebhookSender
	cipher: ReturnType<typeof makeCipher>
}

const HooksInput = z
	.array(z.strictObject({ event: z.string().regex(EVENT_NAME), url: z.string().max(2048) }))
	.max(MAX_HOOKS)
const badHooks = (message: string, hint: string, path = '') =>
	invalid('invalid_hooks', 'Webhooks inválidos', [issue('bad_value', message, hint, path)])

export class ListHooks {
	constructor(private readonly deps: Deps) {}

	async execute(actor: Actor, hardwareId: string) {
		const d = await findV2(this.deps.repo, actor, hardwareId)
		return (await this.deps.webhooks.list(d.id)).map(({ event, url }) => ({ event, url }))
	}
}

// PUT reemplaza la lista. Un par (event, url) que ya estaba conserva su secreto; el de uno nuevo solo se ve aquí.
export class PutHooks {
	constructor(private readonly deps: Deps) {}

	async execute(actor: Actor, hardwareId: string, body: unknown) {
		const { repo, webhooks, sender, cipher } = this.deps
		const d = await findV2(repo, actor, hardwareId)
		const r = HooksInput.safeParse(body)
		if (!r.success)
			throw badHooks(`Se espera [{event, url}] con ${MAX_HOOKS} como mucho`, `event cumple ${EVENT_NAME.source}`)
		if (new Set(r.data.map((h) => `${h.event} ${h.url}`)).size !== r.data.length)
			throw badHooks('Hay un webhook repetido', 'Deja uno de cada')
		for (const [i, h] of r.data.entries())
			// mensaje único: no dice si el nombre no existe o si lleva a la red interna
			if (!(await sender.allows(h.url)))
				throw badHooks('URL no permitida', 'https pública en el puerto 443, sin usuario ni contraseña', `/${i}/url`)

		const old = await webhooks.list(d.id)
		const hooks = r.data.map((h) => {
			const kept = old.find((o) => o.event === h.event && o.url === h.url)
			if (kept) return { ...h, id: kept.id, secret: undefined }
			const secret = `whsec_${randomBytes(32).toString('base64url')}`
			return { ...h, id: randomUUID(), secret }
		})
		await webhooks.replace(
			d.id,
			hooks.filter((h) => !h.secret).map((h) => h.id),
			hooks.flatMap(({ id, event, url, secret }) =>
				secret ? [{ id, event, url, secretEnc: cipher.encrypt(secret) }] : [],
			),
		)
		return hooks.map(({ event, url, secret }) => ({ event, url, ...(secret && { secret }) }))
	}
}

type Target = Pick<DisplayRecord, 'id' | 'ownerId' | 'hardwareId'>

// shortcut: cola, en vuelo y orden son por instancia y se pierden al reiniciar; con varias réplicas o entrega
// garantizada, pasarlo a una cola en Redis. Los topes por minuto y el circuito sí son compartidos.
export function makeWebhookDispatcher(
	deps: Omit<Deps, 'repo'> & { setVars: Pick<SetVars, 'execute'>; redis: Redis; logger: Logger },
): DisplayEventHooks {
	const { webhooks, sender, cipher, setVars, redis, logger } = deps
	const users = new Map<string, { active: number; queue: [Target, DeviceEvent][] }>()

	async function deliver(d: Target, event: DeviceEvent) {
		for (const hook of await webhooks.list(d.id)) {
			if (hook.event !== event.name) continue
			const failures = `whfail:${hook.id}`
			if (Number(await redis.get(failures)) >= MAX_FAILURES) continue // circuito abierto
			if (
				!(await hit(redis, 'webhook-display', d.id, 60, PER_DISPLAY_PER_MIN)) ||
				!(await hit(redis, 'webhook-user', d.ownerId, 60, PER_USER_PER_MIN))
			)
				return logger.warn({ displayId: d.id }, 'webhook descartado: demasiadas entregas por minuto')

			const ts = Math.floor(Date.now() / 1000)
			const data = Object.fromEntries(event.data)
			const body = JSON.stringify({ display: d.hardwareId, name: event.name, data, id: event.id, ts })
			const v1 = createHmac('sha256', cipher.decrypt(hook.secretEnc)).update(`${ts}.${event.id}.${body}`).digest('hex')
			let response: Buffer
			try {
				response = await sender.post(
					hook.url,
					{ 'content-type': 'application/json', 'x-md-signature': `t=${ts},v1=${v1}` },
					body,
				)
			} catch (err) {
				await redis.incr(failures)
				await redis.expire(failures, OPEN_SEC)
				// sin la URL: puede llevar credenciales en la ruta
				logger.warn({ err: (err as Error).message, hookId: hook.id }, 'webhook fallido')
				continue
			}
			await redis.del(failures)

			let vars: unknown
			try {
				vars = (JSON.parse(response.toString()) as { vars?: unknown } | null)?.vars
			} catch {
				continue // una respuesta que no es JSON solo confirma la entrega
			}
			if (vars === undefined) continue
			// como un PATCH /vars del dueño: mismas validaciones (validateVars) y mismo aviso a la pantalla
			await setVars.execute({ kind: 'user', userId: d.ownerId }, d.hardwareId, vars, 'merge')
		}
	}

	async function drain(ownerId: string, user: { active: number; queue: [Target, DeviceEvent][] }) {
		user.active++
		for (let job = user.queue.shift(); job; job = user.queue.shift())
			await deliver(...job).catch((err) => logger.warn({ err, displayId: job![0].id }, 'webhook no aplicado'))
		if (--user.active === 0) users.delete(ownerId)
	}

	return {
		dispatch({ id, ownerId, hardwareId }, event) {
			const user = users.get(ownerId) ?? { active: 0, queue: [] }
			users.set(ownerId, user)
			if (user.queue.length >= MAX_QUEUE) return logger.warn({ displayId: id }, 'webhook descartado: cola llena')
			user.queue.push([{ id, ownerId, hardwareId }, event])
			if (user.active < IN_FLIGHT) void drain(ownerId, user)
		},
	}
}
