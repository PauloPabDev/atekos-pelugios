// Acciones HTTP (SPEC 2.4 §5.3): un evento de la placa (o una alerta) → una petición HTTPS del servidor. Sustituyen y
// amplían a los webhooks, que siguen como alias (`/hooks`). Guardas de siempre: https:443, SSRF con comprobación en la
// conexión, sin redirecciones, 5 s, respuesta ≤ 4 KB, circuito y cuota por usuario.
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import {
	ActionRuleInput,
	EVENT_NAME,
	MAX_ACTIONS,
	type ActionDelivery,
	type ActionRule,
	type Scalar,
} from '@atekos/shared/v2'
import type { Logger } from 'pino'
import type { RedisClientType as Redis } from 'redis'
import { z } from 'zod'
import type { makeCipher } from '../../../../shared/crypto'
import { NotFound, TooManyRequests } from '../../../../shared/errors'
import { hit } from '../../../../shared/rate-limit'
import type { Actor } from '../../../devices/domain/policy'
import type {
	DeliveryLog,
	DeviceEvent,
	DisplayActionRepository,
	DisplayEventHooks,
	DisplayRecord,
	StoredAction,
	UiPublisher,
	WebhookSender,
} from '../../domain/ports'
import { HttpStatusError } from '../../infrastructure/webhook-sender'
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
const TESTS_PER_MIN = 10

// Las cabeceras que fija el servidor (o que cambiarían la petición): no se pueden poner a mano.
const FORBIDDEN_HEADERS = new Set([
	'authorization',
	'proxy-authorization',
	'host',
	'cookie',
	'content-length',
	'transfer-encoding',
	'connection',
	'upgrade',
	'te',
	'trailer',
	'expect',
	'x-md-signature',
])
const HEADER_NAME = /^[A-Za-z0-9-]{1,40}$/
const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g
const HOLE = /^(?:name|display|ts|id|data\.[a-z_][a-z0-9_]{0,31})$/

type Deps = Pick<DisplayDeps, 'repo'> & {
	actions: DisplayActionRepository
	sender: WebhookSender
	cipher: ReturnType<typeof makeCipher>
}

// ---------- Huecos {{…}} ----------

type Ctx = { data: Record<string, Scalar>; name: string; display: string; ts: number; id: number }
type Mode = 'raw' | 'url' | 'json' | 'header'

function fill(text: string, ctx: Ctx, mode: Mode) {
	return text.replace(PLACEHOLDER, (_all, key: string) => {
		const v = key.startsWith('data.') ? ctx.data[key.slice(5)] : (ctx as unknown as Record<string, Scalar>)[key]
		const s = v === undefined || v === null ? '' : String(v)
		if (mode === 'url') return encodeURIComponent(s)
		if (mode === 'json') return JSON.stringify(s).slice(1, -1)
		if (mode === 'header') return s.replace(/[\r\n]/g, ' ')
		return s
	})
}
const holes = (text: string) => [...text.matchAll(PLACEHOLDER)].map((m) => m[1]!)
const dataKeys = (a: Pick<StoredAction, 'url' | 'query' | 'headers' | 'body'>) => {
	const texts = [a.url, ...Object.values(a.query ?? {}), ...Object.values(a.headers ?? {})]
	if (a.body && a.body.type !== 'none') texts.push(...(typeof a.body.content === 'string' ? [a.body.content] : Object.values(a.body.content)))
	return [...new Set(texts.flatMap(holes).filter((h) => h.startsWith('data.')).map((h) => h.slice(5)))]
}

export const matches = (on: string, name: string) => on === name || (on === 'alert:*' && name.startsWith('alert:'))

// Un texto que el usuario entiende (sin revelar si un nombre resolvió a la red interna).
export function readable(err: unknown) {
	if (err instanceof HttpStatusError) return `El servidor respondió ${err.status}`
	const m = (err as Error).message ?? ''
	if (m === 'destino no permitido') return 'Destino no permitido'
	if (m.includes('demasiado grande')) return 'La respuesta pasa de 4 KB'
	if (/abort|timeout|timed out/i.test(m) || (err as Error).name === 'TimeoutError') return 'Tiempo agotado (5 s)'
	return 'No se pudo conectar'
}

// ---------- Construir y enviar la petición ----------

type Prepared = { action: StoredAction; secret?: string | undefined; signSecret?: string | undefined }

function build(p: Prepared, ctx: Ctx) {
	const { action: a } = p
	const url = new URL(fill(a.url, ctx, 'url'))
	for (const [k, v] of Object.entries(a.query ?? {})) url.searchParams.append(k, fill(v, ctx, 'raw'))
	const headers: Record<string, string> = {}
	let body: string | undefined
	if (!a.body && a.method !== 'GET' && a.method !== 'DELETE') {
		headers['content-type'] = 'application/json'
		body = JSON.stringify({ display: ctx.display, name: ctx.name, data: ctx.data, id: ctx.id, ts: ctx.ts }) // como los webhooks
	} else if (a.body?.type === 'json') {
		headers['content-type'] = 'application/json'
		body =
			typeof a.body.content === 'string'
				? fill(a.body.content, ctx, 'json')
				: JSON.stringify(Object.fromEntries(Object.entries(a.body.content).map(([k, v]) => [k, fill(v, ctx, 'raw')])))
	} else if (a.body?.type === 'form') {
		headers['content-type'] = 'application/x-www-form-urlencoded'
		body = new URLSearchParams(Object.entries(a.body.content).map(([k, v]): [string, string] => [k, fill(v, ctx, 'raw')])).toString()
	}
	for (const [k, v] of Object.entries(a.headers ?? {})) headers[k.toLowerCase()] = fill(v, ctx, 'header')
	if (a.authType === 'bearer' && p.secret) headers.authorization = `Bearer ${p.secret}`
	if (a.authType === 'header' && p.secret && a.authName) headers[a.authName.toLowerCase()] = p.secret
	if (a.sign && p.signSecret) {
		const v1 = createHmac('sha256', p.signSecret).update(`${ctx.ts}.${ctx.id}.${body ?? ''}`).digest('hex')
		headers['x-md-signature'] = `t=${ctx.ts},v1=${v1}`
	}
	return { url: url.toString(), headers, body }
}

/** Envía una acción y devuelve el resultado, sin lanzar nunca por el destino. */
async function send(deps: Pick<Deps, 'sender' | 'cipher'>, a: StoredAction, ctx: Ctx) {
	const started = Date.now()
	const unseal = (s?: string) => (s ? deps.cipher.decrypt(s) : undefined)
	try {
		const req = build({ action: a, secret: unseal(a.authSecretEnc), signSecret: unseal(a.signSecretEnc) }, ctx)
		const { status, body } = await deps.sender.request(a.method, req.url, req.headers, req.body)
		return { ok: true as const, ms: Date.now() - started, status, response: body }
	} catch (err) {
		return {
			ok: false as const,
			ms: Date.now() - started,
			status: err instanceof HttpStatusError ? err.status : undefined,
			error: readable(err),
		}
	}
}

// ---------- Validación y conversión ----------

const ActionsInput = z.array(ActionRuleInput).max(MAX_ACTIONS)
const bad = (path: string, message: string, hint: string) =>
	invalid('invalid_actions', 'Acciones inválidas', [issue('bad_value', message, hint, path)])
const URL_HINT = 'https pública en el puerto 443, sin usuario ni contraseña'

// el mismo mensaje para todo destino prohibido: no dice si el nombre no existe o lleva a la red interna
async function checkUrl(sender: WebhookSender, url: string, path: string) {
	// el host no puede llevar huecos: lo que se comprueba aquí es lo que se conectará
	const sample = url.replace(PLACEHOLDER, 'x')
	if (!/^https:\/\/[^/?#{]+/i.test(url) || !(await sender.allows(sample))) throw bad(path, 'URL no permitida', URL_HINT)
}

function checkHoles(texts: Record<string, string>) {
	for (const [path, text] of Object.entries(texts))
		for (const h of holes(text))
			if (!HOLE.test(h)) throw bad(path, `Hueco no válido {{${h}}}`, 'Usa {{data.x}}, {{name}}, {{display}} o {{ts}}')
}

function toRule(a: StoredAction, signSecret?: string): ActionRule {
	return {
		id: a.id,
		on: a.on,
		name: a.name,
		enabled: a.enabled,
		method: a.method,
		url: a.url,
		...(a.query && { query: a.query }),
		...(a.headers && { headers: a.headers }),
		...(a.body && { body: a.body }),
		auth:
			a.authType === 'none'
				? { type: 'none' }
				: a.authType === 'bearer'
					? { type: 'bearer', hasSecret: !!a.authSecretEnc }
					: { type: 'header', name: a.authName ?? '', hasSecret: !!a.authSecretEnc },
		sign: a.sign,
		applyResponseVars: a.applyResponseVars,
		...(signSecret && { signSecret }),
	}
}

export class ListActions {
	constructor(private readonly deps: Pick<Deps, 'repo' | 'actions'>) {}

	async execute(actor: Actor, hardwareId: string) {
		const d = await findV2(this.deps.repo, actor, hardwareId)
		return (await this.deps.actions.list(d.id)).map((a) => toRule(a))
	}
}

// PUT reemplaza la lista. Una acción con `id` conocido conserva sus secretos si no se mandan otros; el de firma de una
// nueva (o de una que activa `sign`) solo se ve en esta respuesta.
export class PutActions {
	constructor(private readonly deps: Deps) {}

	async execute(actor: Actor, hardwareId: string, body: unknown) {
		const { repo, actions, sender, cipher } = this.deps
		const d = await findV2(repo, actor, hardwareId)
		const r = ActionsInput.safeParse(body)
		if (!r.success)
			throw invalid(
				'invalid_actions',
				'Acciones inválidas',
				r.error.issues.map((i) => issue('bad_value', i.message, `Se esperan como mucho ${MAX_ACTIONS} acciones`, `/${i.path.join('/')}`)),
			)
		const old = new Map((await actions.list(d.id)).map((a) => [a.id, a]))
		const seen = new Set<string>()
		const out: { stored: StoredAction; signSecret?: string }[] = []
		for (const [i, input] of r.data.entries()) {
			const p = `/${i}`
			await checkUrl(sender, input.url, `${p}/url`)
			checkHoles({
				[`${p}/url`]: input.url,
				...Object.fromEntries(Object.entries(input.query ?? {}).map(([k, v]) => [`${p}/query/${k}`, v])),
				...Object.fromEntries(Object.entries(input.headers ?? {}).map(([k, v]) => [`${p}/headers/${k}`, v])),
				...(input.body && input.body.type !== 'none'
					? Object.fromEntries(
							(typeof input.body.content === 'string' ? [input.body.content] : Object.values(input.body.content)).map((v, n) => [
								`${p}/body/content/${n}`,
								v,
							]),
						)
					: {}),
			})
			for (const k of Object.keys(input.headers ?? {}))
				if (!HEADER_NAME.test(k) || FORBIDDEN_HEADERS.has(k.toLowerCase()))
					throw bad(`${p}/headers/${k}`, `Cabecera no permitida «${k}»`, 'Para credenciales usa auth; Authorization, Host y Cookie los pone el servidor')
			if (Object.values(input.headers ?? {}).some((v) => /[\r\n]/.test(v))) throw bad(`${p}/headers`, 'Cabecera con saltos de línea', 'Quítalos')
			if (input.body && input.body.type !== 'none' && (input.method === 'GET' || input.method === 'DELETE'))
				throw bad(`${p}/body`, `${input.method} no lleva cuerpo`, 'Usa query o cambia el método')
			if (input.body?.type === 'json' && typeof input.body.content === 'string' && !holes(input.body.content).length) {
				try {
					JSON.parse(input.body.content)
				} catch {
					throw bad(`${p}/body/content`, 'El cuerpo JSON no es válido', 'Revisa comillas y llaves')
				}
			}
			const auth = input.auth
			if (auth.type === 'header' && FORBIDDEN_HEADERS.has(auth.name.toLowerCase()) && auth.name.toLowerCase() !== 'authorization')
				throw bad(`${p}/auth/name`, `Cabecera no permitida «${auth.name}»`, 'Usa por ejemplo X-API-Key')

			const prev = input.id ? old.get(input.id) : undefined
			const id = prev && !seen.has(prev.id) ? prev.id : randomUUID()
			seen.add(id)
			// el secreto: el nuevo, o el anterior si sigue siendo el mismo tipo de autenticación
			let authSecretEnc: string | undefined
			if (auth.type !== 'none') {
				authSecretEnc = auth.secret ? cipher.encrypt(auth.secret) : prev?.authType === auth.type ? prev.authSecretEnc : undefined
				if (!authSecretEnc) throw bad(`${p}/auth/secret`, 'Falta el secreto de la autenticación', 'Mándalo al guardar')
			}
			let signSecret: string | undefined
			let signSecretEnc = input.sign ? prev?.signSecretEnc : undefined
			if (input.sign && !signSecretEnc) {
				signSecret = `whsec_${randomBytes(32).toString('base64url')}`
				signSecretEnc = cipher.encrypt(signSecret)
			}
			out.push({
				stored: {
					id,
					position: i,
					on: input.on,
					name: input.name,
					enabled: input.enabled,
					method: input.method,
					url: input.url,
					query: input.query && Object.keys(input.query).length ? input.query : undefined,
					headers: input.headers && Object.keys(input.headers).length ? input.headers : undefined,
					body: input.body,
					authType: auth.type,
					authName: auth.type === 'header' ? auth.name : undefined,
					authSecretEnc,
					sign: !!input.sign,
					signSecretEnc,
					applyResponseVars: !!input.applyResponseVars,
				},
				...(signSecret && { signSecret }),
			})
		}
		await actions.replace(
			d.id,
			out.map((o) => o.stored),
		)
		return out.map((o) => toRule(o.stored, o.signSecret))
	}
}

// ---------- Alias /hooks ----------

const HooksInput = z
	.array(z.strictObject({ event: z.string().regex(EVENT_NAME), url: z.string().max(2048) }))
	.max(MAX_HOOKS)
const badHooks = (message: string, hint: string, path = '') =>
	invalid('invalid_hooks', 'Webhooks inválidos', [issue('bad_value', message, hint, path)])

// Un webhook es una acción con la forma de siempre: POST firmado con el JSON de siempre y la respuesta {"vars"} aplicada.
const isHook = (a: StoredAction) =>
	a.method === 'POST' &&
	a.authType === 'none' &&
	!a.query &&
	!a.headers &&
	!a.body &&
	a.sign &&
	a.applyResponseVars &&
	EVENT_NAME.test(a.on)

export class ListHooks {
	constructor(private readonly deps: Pick<Deps, 'repo' | 'actions'>) {}

	async execute(actor: Actor, hardwareId: string) {
		const d = await findV2(this.deps.repo, actor, hardwareId)
		return (await this.deps.actions.list(d.id)).filter(isHook).map(({ on, url }) => ({ event: on, url }))
	}
}

// PUT reemplaza los webhooks (las demás acciones no se tocan). Un par (event, url) que ya estaba conserva su secreto;
// el de uno nuevo solo se ve aquí.
export class PutHooks {
	constructor(private readonly deps: Deps) {}

	async execute(actor: Actor, hardwareId: string, body: unknown) {
		const { repo, actions, sender, cipher } = this.deps
		const d = await findV2(repo, actor, hardwareId)
		const r = HooksInput.safeParse(body)
		if (!r.success)
			throw badHooks(`Se espera [{event, url}] con ${MAX_HOOKS} como mucho`, `event cumple ${EVENT_NAME.source}`)
		if (new Set(r.data.map((h) => `${h.event} ${h.url}`)).size !== r.data.length)
			throw badHooks('Hay un webhook repetido', 'Deja uno de cada')
		for (const [i, h] of r.data.entries())
			// mensaje único: no dice si el nombre no existe o si lleva a la red interna
			if (!/^https:\/\//i.test(h.url) || !(await sender.allows(h.url)))
				throw badHooks('URL no permitida', URL_HINT, `/${i}/url`)

		const all = await actions.list(d.id)
		const others = all.filter((a) => !isHook(a))
		if (others.length + r.data.length > MAX_ACTIONS)
			throw badHooks(`Con las demás acciones pasarías de ${MAX_ACTIONS}`, 'Quita alguna acción')
		const old = all.filter(isHook)
		const hooks = r.data.map((h) => {
			const kept = old.find((o) => o.on === h.event && o.url === h.url)
			if (kept) return { stored: kept, secret: undefined }
			const secret = `whsec_${randomBytes(32).toString('base64url')}`
			const stored: StoredAction = {
				id: randomUUID(),
				position: 0,
				on: h.event,
				name: h.event,
				enabled: true,
				method: 'POST',
				url: h.url,
				authType: 'none',
				sign: true,
				signSecretEnc: cipher.encrypt(secret),
				applyResponseVars: true,
			}
			return { stored, secret }
		})
		await actions.replace(d.id, [...others, ...hooks.map((h) => h.stored)])
		return hooks.map(({ stored, secret }) => ({ event: stored.on, url: stored.url, ...(secret && { secret }) }))
	}
}

// ---------- Entrega ----------

type Target = Pick<DisplayRecord, 'id' | 'ownerId' | 'hardwareId'>
type Dispatcher = DisplayEventHooks & {
	test(d: Target, actionId: string, data?: Record<string, Scalar>): Promise<ActionDelivery>
}

// shortcut: cola, en vuelo y orden son por instancia y se pierden al reiniciar; con varias réplicas o entrega
// garantizada, pasarlo a una cola en Redis. Los topes por minuto y el circuito sí son compartidos.
export function makeActionDispatcher(
	deps: Omit<Deps, 'repo'> & {
		setVars: Pick<SetVars, 'execute'>
		redis: Redis
		logger: Logger
		deliveries?: DeliveryLog
		ui?: UiPublisher
	},
): Dispatcher {
	const { actions, setVars, redis, logger, deliveries, ui } = deps
	const users = new Map<string, { active: number; queue: [Target, DeviceEvent][] }>()

	async function log(d: Target, a: StoredAction, event: string, r: Awaited<ReturnType<typeof send>>, test = false) {
		const entry: ActionDelivery = {
			actionId: a.id,
			event,
			ok: r.ok,
			...(r.status !== undefined && { status: r.status }),
			ms: r.ms,
			at: new Date().toISOString(),
			...(!r.ok && { error: r.error }),
			...(test && { test }),
		}
		await deliveries?.record(d.id, entry).catch((err) => logger.warn({ err }, 'no se pudo guardar la entrega'))
		await ui
			?.publish(d.ownerId, {
				type: 'delivery',
				data: {
					displayId: d.id,
					actionId: entry.actionId,
					ok: entry.ok,
					...(entry.status !== undefined && { status: entry.status }),
					ms: entry.ms,
					at: entry.at,
					...(entry.error && { error: entry.error }),
				},
			})
			.catch(() => {})
		return entry
	}

	const ctxOf = (d: Target, event: DeviceEvent, data = Object.fromEntries(event.data)): Ctx => ({
		data,
		name: event.name,
		display: d.hardwareId,
		ts: Math.floor(Date.now() / 1000),
		id: event.id,
	})

	async function deliver(d: Target, event: DeviceEvent) {
		for (const a of await actions.list(d.id)) {
			if (!a.enabled || !matches(a.on, event.name)) continue
			const failures = `whfail:${a.id}`
			if (Number(await redis.get(failures)) >= MAX_FAILURES) continue // circuito abierto
			if (
				!(await hit(redis, 'webhook-display', d.id, 60, PER_DISPLAY_PER_MIN)) ||
				!(await hit(redis, 'webhook-user', d.ownerId, 60, PER_USER_PER_MIN))
			)
				return logger.warn({ displayId: d.id }, 'acción descartada: demasiadas entregas por minuto')

			const r = await send(deps, a, ctxOf(d, event))
			await log(d, a, event.name, r)
			if (!r.ok) {
				await redis.incr(failures)
				await redis.expire(failures, OPEN_SEC)
				// sin la URL: puede llevar credenciales en la ruta
				logger.warn({ err: r.error, actionId: a.id }, 'acción fallida')
				continue
			}
			await redis.del(failures)
			if (!a.applyResponseVars) continue

			let vars: unknown
			try {
				vars = (JSON.parse(r.response.toString()) as { vars?: unknown } | null)?.vars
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
			await deliver(...job).catch((err) => logger.warn({ err, displayId: job![0].id }, 'acción no aplicada'))
		if (--user.active === 0) users.delete(ownerId)
	}

	return {
		dispatch({ id, ownerId, hardwareId }, event) {
			const user = users.get(ownerId) ?? { active: 0, queue: [] }
			users.set(ownerId, user)
			if (user.queue.length >= MAX_QUEUE) return logger.warn({ displayId: id }, 'acción descartada: cola llena')
			user.queue.push([{ id, ownerId, hardwareId }, event])
			if (user.active < IN_FLIGHT) void drain(ownerId, user)
		},
		// Un evento de muestra: no toca el circuito ni las variables de la pantalla.
		async test(d, actionId, data) {
			const a = (await actions.list(d.id)).find((x) => x.id === actionId)
			if (!a) throw NotFound('Acción')
			if (!(await hit(redis, 'action-test', d.ownerId, 60, TESTS_PER_MIN))) throw TooManyRequests()
			const name = a.on === 'alert:*' ? 'alert:test' : a.on
			const sample = Object.fromEntries(dataKeys(a).map((k) => [k, data?.[k] ?? 'prueba']))
			const event: DeviceEvent = { name, data: Object.entries({ ...sample, ...data }), id: 0, boot: 0 }
			return log(d, a, name, await send(deps, a, ctxOf(d, event)), true)
		},
	}
}

export class TestAction {
	constructor(private readonly deps: Pick<Deps, 'repo'> & { dispatcher: Dispatcher }) {}

	async execute(actor: Actor, hardwareId: string, actionId: string, data?: Record<string, Scalar>) {
		const d = await findV2(this.deps.repo, actor, hardwareId)
		return this.deps.dispatcher.test(d, actionId, data)
	}
}

export class ListDeliveries {
	constructor(private readonly deps: Pick<Deps, 'repo'> & { deliveries: DeliveryLog }) {}

	async execute(actor: Actor, hardwareId: string) {
		return this.deps.deliveries.list((await findV2(this.deps.repo, actor, hardwareId)).id)
	}
}
