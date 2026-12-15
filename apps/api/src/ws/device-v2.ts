import { randomUUID } from 'node:crypto'
import { AlertMessage, ClientMessage, LIMITS, pruneValues, type ServerMessage, type Vars } from '@atekos/shared/v2'
import type { Logger } from 'pino'
import { WebSocket } from 'ws'
import type { Container } from '../container'
import { fragment } from '../modules/displays/application/messages'
import {
	deviceLists,
	syncDisplay,
	templateAssets,
	type Ack,
	type AckMatch,
	type DeviceLink,
} from '../modules/displays/application/mdp2/sync'
import { activeTemplateV2 } from '../modules/displays/application/access'
import { deviceVars } from '../modules/displays/application/mdp2/vars'
import type { DisplayRecord, Mdp2Info, Mdp2Signal, OutMessage, SyncProblem } from '../modules/displays/domain/ports'
import { hit } from '../shared/rate-limit'

// Conexión de una pantalla MDP2 (CONTRATO §10). El servidor no se fía de ella: cola acotada, cubo de fichas y todo
// lo que envía pasa por zod. Dos colas independientes: la de entrada (en orden) y la de salida (`pump`), que puede
// estar esperando un ack mientras la de entrada sigue atendiendo.

const MAX_QUEUE = 100
const RATE_PER_SEC = 20
const BURST = 40
const ACK_TIMEOUT_MS = 10_000
const NEED_EVERY_MS = 30_000
const HELLOS_PER_MIN = 10 // cada hello sin caché reenvía hasta 1 MB; un reinicio gasta uno
const MAX_BUFFERED = 4 * 1024 * 1024 // una pantalla que no lee no hace crecer la memoria sin fin

type Hello = Extract<ClientMessage, { type: 'hello' }>
type VarsMessage = Extract<ServerMessage, { type: 'vars' }>

// Unas variables en mensajes de ≤max bytes. `replace` solo en el primero: los demás añaden.
function varsMessages(mode: VarsMessage['mode'], v: Vars, max: number): VarsMessage[] {
	const chunks: [string, Vars[string]][][] = [[]]
	let size = 40 // el sobre
	for (const entry of Object.entries(v)) {
		const bytes = Buffer.byteLength(JSON.stringify(Object.fromEntries([entry]))) - 1
		if (size + bytes > max && chunks.at(-1)!.length) {
			chunks.push([])
			size = 40
		}
		chunks.at(-1)!.push(entry)
		size += bytes
	}
	return chunks.map((c, i) => ({ type: 'vars', mode: i ? 'set' : mode, v: Object.fromEntries(c) }))
}

export function makeV2Connection(o: {
	ws: WebSocket
	display: DisplayRecord
	connId: string
	c: Container
	log: Logger
	/** Hizo un hello válido: desde aquí recibe lo que publique el outbox. */
	onReady: (generation: () => number | undefined) => void
}) {
	const { ws, display: d, connId, c, log } = o
	const { repo, presence, outbox, v2, ui } = c.displays
	let ready = false
	let synced = false // hello procesado: la salida puede empezar
	let generation: number | undefined
	let info: Mdp2Info | undefined
	let boot = 0
	let link: DeviceLink
	// §7: `info` hacia el panel como mucho cada 5 s
	let infoAt = 0
	const announceInfo = () => {
		if (!info || Date.now() - infoAt < 5000) return
		infoAt = Date.now()
		ui.publish(d.ownerId, {
			type: 'info',
			data: {
				displayId: d.id,
				fw: info.fw,
				...(info.rssi !== undefined && { rssi: info.rssi }),
				...((info.heap ?? info.mem?.heap) !== undefined && { heap: (info.heap ?? info.mem?.heap)! }),
				...(info.mem && { fs: info.mem.fs }),
				...(info.uptime !== undefined && { uptime: info.uptime }),
				...(info.errors !== undefined && { errors: info.errors }),
			},
		}).catch((err) => log.warn({ err }, 'no se pudo avisar al panel'))
	}

	// ---------- Salida ----------

	function send(msg: OutMessage) {
		// Lo que no es un asset la pantalla lo recibe en un búfer del tamaño de su plantilla (no de `limits.msg`):
		// las variables que no quepan van troceadas, y las de un evento, por delante de él.
		const v = msg.type === 'vars' || msg.type === 'event' ? msg.v : undefined
		if (v && info) {
			const max = Math.min(info.limits.msg, info.limits.tpl)
			if (Buffer.byteLength(JSON.stringify(msg)) > max) {
				if (msg.type === 'vars') {
					const parts = varsMessages(msg.mode, v, max)
					if (parts.length > 1) return parts.forEach(transmit)
				} else if (msg.type === 'event') {
					varsMessages('set', v, max).forEach(transmit)
					return transmit({ type: 'event', name: msg.name })
				}
			}
		}
		transmit(msg)
	}

	function transmit(msg: OutMessage) {
		if (ws.readyState !== WebSocket.OPEN) return
		if (ws.bufferedAmount > MAX_BUFFERED) return ws.terminate()
		const data = JSON.stringify(msg)
		const bytes = Buffer.byteLength(data)
		if (bytes > LIMITS.messageBytes) return log.error({ type: msg.type, bytes }, 'mensaje a pantalla demasiado grande')
		if (bytes <= LIMITS.frameBytes) return ws.send(data)
		// frag v2 limita el id a 32 caracteres
		for (const frame of fragment(data, randomUUID().replaceAll('-', ''))) ws.send(frame)
	}

	let waiting: { match: AckMatch; done: (a: Ack | null) => void } | undefined
	const request = (msg: ServerMessage, match: AckMatch) => {
		// lo que no cabe en la pantalla no se le manda
		const bytes = Buffer.byteLength(JSON.stringify(msg))
		if (info && bytes > info.limits.msg)
			return Promise.resolve<Ack>({ type: 'ack', of: match.of, ok: false, reason: 'limit' })
		return new Promise<Ack | null>((resolve) => {
			if (ws.readyState !== WebSocket.OPEN) return resolve(null)
			// 10 s más lo que tarda en llegar y escribirse en flash a 10 KB/s
			const timer = setTimeout(() => done(null), ACK_TIMEOUT_MS + bytes / 10)
			const done = (a: Ack | null) => {
				clearTimeout(timer)
				waiting = undefined
				resolve(a)
			}
			waiting = { match, done }
			send(msg)
		})
	}

	function onAck(a: Ack) {
		const m = waiting?.match
		const matches = m && a.of === m.of && (m.of === 'asset' ? (a.id ?? m.id) === m.id : (a.rev ?? m.rev) === m.rev)
		if (!matches && !take()) return // el que nadie espera gasta ficha: no inunda el registro
		log[a.ok ? 'debug' : 'warn']({ ack: a }, 'ack de pantalla')
		if (matches) waiting!.done(a)
	}

	// Lo pendiente se acumula sin crecer (las variables, por clave) y se lee de la BD justo al enviarlo.
	const pending = { resync: false, replace: false, keys: new Set<string>(), queue: [] as OutMessage[] }
	let pumping = false

	function notify(s: Mdp2Signal) {
		if (s.kind === 'cmd' && s.cmd.op === 'clear') link.tpl = null // la placa la olvida: un refresh la reenvía
		// una sola petición de estado esperando, por mucho que pregunten durante una transferencia larga
		if (s.kind === 'cmd' && s.cmd.op === 'state' && pending.queue.some((m) => m.type === 'cmd' && m.op === 'state'))
			return
		if (s.kind === 'resync') pending.resync = true
		else if (s.kind === 'vars') {
			if (s.keys === null) pending.replace = true
			else for (const k of s.keys) pending.keys.add(k)
		} else pending.queue.push(s.kind === 'cmd' ? s.cmd : { type: 'event', name: s.name, ...(s.v && { v: s.v }) })
		if (pending.queue.length > MAX_QUEUE) return ws.close(1013, 'cola llena')
		void pump()
	}

	async function pump() {
		if (pumping || !synced) return
		pumping = true
		try {
			while (ws.readyState === WebSocket.OPEN) {
				if (pending.resync) {
					pending.resync = pending.replace = false
					pending.keys.clear()
					const r = await syncDisplay({ repo, assets: v2.assets }, d.id, link)
					if (r === 'timeout') ws.close(1013, 'sin ack de la plantilla')
					else if (r === 'gone') ws.close(1008, 'pantalla borrada')
					else await report(r)
				} else if (pending.replace || pending.keys.size) {
					const keys = pending.replace ? null : [...pending.keys]
					pending.replace = false
					pending.keys.clear()
					const fresh = await repo.findById(d.id)
					if (!fresh) return ws.close(1008, 'pantalla borrada')
					const active = await activeTemplateV2(repo, fresh)
					const lists = deviceLists(info!, active)
					const all = deviceVars(fresh, lists)
					// §8.4: un `replace` nunca lleva valores que la plantilla no declara (las constantes, sí)
					if (keys === null)
						send({
							type: 'vars',
							mode: 'replace',
							v: deviceVars({ values: pruneValues(fresh.values, active).values, constants: fresh.constants }, lists),
						})
					else
						send({
							type: 'vars',
							mode: 'set',
							// una clave que ya no está vuelve a su valor inicial
							// hasOwn: «constructor» es un nombre de variable válido
							v: Object.fromEntries(keys.map((k) => [k, Object.hasOwn(all, k) ? all[k]! : null])),
						})
				} else if (pending.queue.length) send(pending.queue.shift()!)
				else break
			}
		} catch (err) {
			log.error({ err }, 'error enviando a la pantalla')
			ws.close(1011, 'error interno')
		} finally {
			pumping = false
		}
	}

	// «Avisa al dueño»: los problemas de la última sincronización quedan en `info` (GET /displays/:id).
	async function report(problems: SyncProblem[]) {
		// una conexión ya reemplazada no pisa la ficha de la nueva
		if (ws.readyState !== WebSocket.OPEN || !info || (!problems.length && !info.problems?.length)) return
		if (problems.length) log.warn({ problems }, 'la pantalla no cargó todo')
		info = { ...info, problems: problems.slice(0, 10) }
		await repo.seen(d.id, info)
	}

	// ---------- Entrada ----------

	let tokens = BURST
	let refilled = Date.now()
	const take = () => {
		const now = Date.now()
		tokens = Math.min(BURST, tokens + ((now - refilled) / 1000) * RATE_PER_SEC)
		refilled = now
		if (tokens < 1) return false
		tokens--
		return true
	}

	let queue = Promise.resolve()
	let queued = 0
	function receive(json: unknown) {
		if (ws.readyState !== WebSocket.OPEN) return
		const type = (json as { type?: unknown } | null)?.type
		// Los ack no se encolan: la salida los está esperando.
		if (ready && type === 'ack') {
			const r = ClientMessage.safeParse(json)
			if (r.data?.type === 'ack') onAck(r.data)
			return
		}
		if (!take()) return // inundación: se descarta sin ack (un `event` se reintenta)
		if (queued >= MAX_QUEUE) return ws.close(1013, 'cola llena')
		queued++
		queue = queue
			.then(() => handle(json))
			.catch((err) => {
				// sin cerrar, un evento posterior haría pasar por reintento el que ha fallado
				log.error({ err }, 'error procesando un mensaje')
				ws.close(1011, 'error interno')
			})
			.finally(() => queued--)
	}

	// 2.4: `alert` va aparte de ClientMessage (que es del contrato 2.2) y se ignora si la placa no es 2.4
	async function handle(json: unknown) {
		if (ws.readyState !== WebSocket.OPEN) return
		if (ready && (json as { type?: unknown } | null)?.type === 'alert') {
			const a = AlertMessage.safeParse(json)
			if (!a.success) return log.warn({ issues: a.error.issues }, 'alert ignorada')
			await v2.receiveAlert.execute(d, boot, a.data)
			return send({ type: 'ack', of: 'alert', id: a.data.id })
		}
		const r = ClientMessage.safeParse(json)
		if (!ready && r.data?.type !== 'hello') return ws.close(1008, 'falta hello')
		if (!r.success)
			return log.warn({ type: (json as { type?: unknown }).type, issues: r.error.issues }, 'mensaje ignorado')
		const m = r.data
		switch (m.type) {
			case 'hello':
				return ready ? log.warn('hello repetido') : hello(m)
			case 'event':
				await v2.receiveEvent.execute(d, boot, m)
				return send({ type: 'ack', of: 'event', id: m.id }) // directo: no espera a la sincronización
			case 'need':
				return need(m.what, m.id)
			case 'state':
				return v2.state.saveState(d.id, m)
			case 'info': {
				if (m.deviceId !== undefined && !sameDevice(m.deviceId)) return ws.close(1008, 'deviceId no coincide')
				// la ficha es lo del info que no es del protocolo
				const rest = Object.fromEntries(
					Object.entries(m).filter(([k]) => !['type', 'protocol', 'deviceId', 'have'].includes(k)),
				)
				info = { ...info!, ...rest, receivedAt: new Date().toISOString() }
				announceInfo()
				return repo.seen(d.id, info)
			}
		}
	}

	const sameDevice = (deviceId: string) => deviceId.toLowerCase() === d.hardwareId.toLowerCase()

	async function hello(m: Hello) {
		if (!sameDevice(m.deviceId)) return ws.close(1008, 'deviceId no coincide')
		// antes de la generación: un bucle de reconexión no echa a la conexión que ya está sincronizada
		if (!(await hit(c.redis, 'mdp2-hello', d.id, 60, HELLOS_PER_MIN))) return ws.close(1013, 'demasiadas reconexiones')
		const { fw, display, caps, limits, board, mem, have } = m
		boot = m.boot
		info = {
			protocol: 2,
			fw,
			boot,
			display,
			caps,
			limits,
			...(board !== undefined && { board }),
			...(mem && { mem }),
			receivedAt: new Date().toISOString(),
		}
		link = { info, tpl: have.tpl, assets: { ...have.assets }, send, request }
		// Se registra antes de leer: lo que se publique entretanto queda pendiente y no se pierde.
		ready = true
		o.onReady(() => generation)
		// Una sola conexión por pantalla: las anteriores (en cualquier instancia) se cierran.
		generation = await v2.state.nextGeneration(d.id)
		await outbox.publish(d.id, { type: 'close', before: generation, reason: 'otra conexión' })
		await presence.add(d.id, connId)
		if (ws.readyState !== WebSocket.OPEN) return presence.remove(d.id, connId) // se cerró mientras tanto
		const since = await presence.since(d.id)
		await ui.publish(d.ownerId, {
			type: 'presence',
			data: { displayId: d.id, online: true, at: new Date().toISOString(), ...(since && { connectedSince: since }) },
		})
		announceInfo()
		await repo.seen(d.id, info)
		synced = true
		pending.resync = true
		void pump()
	}

	// Solo lo de la plantilla activa, y cada cosa como mucho una vez cada 30 s.
	const needed = new Map<string, number>()
	async function need(what: 'asset' | 'template', id = '') {
		if (what === 'asset') {
			const current = await repo.findById(d.id)
			const active =
				current && (await repo.listTemplatesV2(d.id)).find((t) => t.template.id === current.activeTemplateId)
			if (!active || !templateAssets(active.template).includes(id)) return
		}
		const key = what === 'asset' ? `asset:${id}` : 'template'
		if (Date.now() - (needed.get(key) ?? 0) < NEED_EVERY_MS) return
		needed.set(key, Date.now())
		if (what === 'asset') delete link.assets[id]
		else link.tpl = null
		notify({ kind: 'resync' })
	}

	return {
		receive,
		notify: (s: Mdp2Signal) => {
			if (ready) notify(s)
		},
		closed: () => waiting?.done(null),
		/** Esperando un ack: la pantalla puede estar ocupada escribiendo flash y no contestar al ping. */
		busy: () => waiting !== undefined,
		isReady: () => ready,
	}
}
