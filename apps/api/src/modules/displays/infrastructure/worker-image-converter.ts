import { Worker } from 'node:worker_threads'
import type { EncodedAsset } from '@atekos/shared/v2'
import { TooManyRequests } from '../../../shared/errors'
import { invalid, issue } from '../application/mdp2/issues'
import { toAssetInput } from '../application/mdp2/assets'
import type { DisplayPreviewRenderer, ImageConverter } from '../domain/ports'

// Lo que bloquearía el event loop (convertir imágenes y dibujar vistas previas) va a un worker, con un cupo común.
const CONCURRENCY = 2
const MAX_WAITING = 8 // cada uno retiene hasta 8 MB
const MAX_PER_OWNER = 2 // en curso o en cola: un usuario no acapara los workers de los demás
const TIMEOUT_MS = 20_000

type Failed = [code: string, message: string, hint: string]
type Reply = { asset?: EncodedAsset; png?: Uint8Array; error?: { status: number; code: string; message: string } }

// En desarrollo y en los tests el código es TypeScript (con tsx); en la imagen, tsup deja dist/asset-worker.js.
const source = import.meta.url.endsWith('.ts')
const script = new URL(source ? './asset-worker.ts' : './asset-worker.js', import.meta.url)

const rejected = (status: number, code: string, message: string, hint: string) =>
	invalid(code, message, [issue(status === 413 ? 'limit' : 'bad_value', message, hint)], status)

const jobs = new Map<string, number>() // ownerId → trabajos suyos
let running = 0
const waiting: (() => void)[] = []

async function forOwner<T>(ownerId: string, job: () => Promise<T>) {
	const mine = jobs.get(ownerId) ?? 0
	if (mine >= MAX_PER_OWNER) throw TooManyRequests()
	jobs.set(ownerId, mine + 1)
	try {
		return await job()
	} finally {
		const left = jobs.get(ownerId)! - 1
		if (left) jobs.set(ownerId, left)
		else jobs.delete(ownerId)
	}
}

// `failed`: código, mensaje y pista si el worker muere o no acaba (sin memoria o sin tiempo: culpa de la entrada).
async function inWorker(workerData: object, failed: Failed) {
	if (running >= CONCURRENCY) {
		if (waiting.length >= MAX_WAITING) throw TooManyRequests()
		await new Promise<void>((go) => waiting.push(go)) // hereda el hueco de quien termina
	} else running++
	let worker: Worker | undefined
	let timer: NodeJS.Timeout | undefined
	try {
		worker = new Worker(script, {
			workerData,
			execArgv: source ? ['--import', 'tsx'] : [],
			resourceLimits: { maxOldGenerationSizeMb: 256 },
		})
		const reply = await new Promise<Reply>((resolve, reject) => {
			timer = setTimeout(() => reject(new Error('tiempo agotado')), TIMEOUT_MS)
			worker!.once('message', resolve)
			worker!.once('error', reject)
			worker!.once('exit', (code) => reject(new Error(`el worker salió (${code})`)))
		}).catch((err: Error) => {
			const [code, message, hint] = failed
			throw rejected(422, code, `${message}: ${err.message}`, hint)
		})
		if (reply.error) throw rejected(reply.error.status, reply.error.code, reply.error.message, failed[2])
		return reply
	} finally {
		clearTimeout(timer)
		void worker?.terminate()
		const next = waiting.shift()
		if (next) next()
		else running--
	}
}

export const makeWorkerImageConverter = (): ImageConverter => ({
	async convert(ownerId, file, opts) {
		const hint = 'Prueba con otra imagen'
		const failed: Failed = ['unsupported_image', 'No se pudo convertir la imagen', hint]
		return (await forOwner(ownerId, () => inWorker({ file, opts }, failed))).asset!
	},
})

export const makeWorkerPreviewRenderer = (): DisplayPreviewRenderer => ({
	async render({ ownerId, assets, ...input }) {
		const preview = {
			...input,
			assets: Object.fromEntries(assets.map((a) => [a.id, toAssetInput(a)])),
			now: Date.now() / 1000, // para $hh, $mm… (en UTC: la zona de la pantalla no se conoce aquí)
		}
		const hint = 'Simplifica la plantilla o baja t'
		const failed: Failed = ['preview_failed', 'No se pudo dibujar la vista previa', hint]
		const { png } = await forOwner(ownerId, () => inWorker({ preview }, failed))
		return Buffer.from(png!)
	},
})
