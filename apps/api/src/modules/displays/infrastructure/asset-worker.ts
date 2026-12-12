import { parentPort, workerData } from 'node:worker_threads'
import { AppError } from '../../../shared/errors'
import type { ConvertOptions } from '../domain/ports'
import { convertImage } from './convert-image'
import { renderPng, type PreviewJob } from './render-preview'

// Entrada del worker_thread: un trabajo por worker (decodificar una imagen o dibujar una vista previa bloquea).
const job = workerData as { file: Uint8Array; opts: ConvertOptions } | { preview: PreviewJob }
try {
	parentPort!.postMessage(
		'preview' in job ? { png: renderPng(job.preview) } : { asset: convertImage(Buffer.from(job.file), job.opts) },
	)
} catch (err) {
	if (!(err instanceof AppError)) throw err
	parentPort!.postMessage({ error: { status: err.status, code: err.code, message: err.message } })
}
