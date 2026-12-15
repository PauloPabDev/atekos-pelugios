import { setTimeout } from 'node:timers/promises'
import express, { type NextFunction, type Request, type Response } from 'express'
import helmet from 'helmet'
import { pinoHttp } from 'pino-http'
import { ZodError } from 'zod'
import type { Container } from './container'
import { AppError, NotFound, UnsupportedMediaType } from './shared/errors'
import { authenticate } from './shared/auth'
import { rateLimit } from './shared/rate-limit'
import { authRoutes } from './modules/auth/infrastructure/http-routes'
import { tokenRoutes } from './modules/tokens/infrastructure/http-routes'
import { deviceRoutes } from './modules/devices/infrastructure/http-routes'
import { telemetryRoutes } from './modules/telemetry/infrastructure/http-routes'
import { displayRoutes } from './modules/displays/infrastructure/http-routes'
import { scheduleRoutes } from './modules/schedules/infrastructure/http-routes'
import { communityRoutes } from './modules/community/http-routes'
import { sharingRoutes } from './modules/sharing/http-routes'
import { oauthConsentRoutes, oauthServerRoutes } from './modules/oauth/infrastructure/http-routes'
import { MCP_PATH } from './modules/oauth/application/provider'
import { enrollRoutes, claimRoutes } from './modules/enrollment/http-routes'
import { liveRoutes } from './modules/live/http-routes'
import { mcpRoutes } from './mcp/http-routes'
import { CONTRACT_FILES, contractJson, contractV2, type ContractFile } from './contract'

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
// Subida de un asset MDP2: la única escritura con cuerpo que no es JSON. PUT nunca es una petición «simple», así
// que otro origen no puede lanzarla sin preflight (y no hay CORS).
const ASSET_UPLOAD = /^\/api\/v1\/displays\/[^/]+\/assets\/[^/]+\/?$/i

// Sin límite, el ping a una BD caída se cuelga (node-redis encola comandos mientras reconecta) y /health nunca da 503.
const within = (p: Promise<unknown>, ms = 2000) =>
	Promise.race([p, setTimeout(ms, undefined, { ref: false }).then(() => Promise.reject(new Error('timeout')))])

export function buildApp(c: Container) {
	const app = express()
	app.set('trust proxy', 1)
	app.use(helmet())
	app.use(
		pinoHttp({
			logger: c.logger,
			redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
		}),
	)
	if (c.oauth) app.use(oauthServerRoutes(c.oauth))
	else c.logger.warn('OAuth y MCP desactivados: falta PUBLIC_URL (docs/MCP.md)')
	// CSRF (§9): las escrituras con cuerpo solo se aceptan en JSON. `Content-Length: 0` no cuenta como cuerpo.
	app.use((req, _res, next) => {
		const hasBody = req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length']) > 0
		const image = req.method === 'PUT' && ASSET_UPLOAD.test(req.path) && req.is('image/*')
		if (WRITE_METHODS.has(req.method) && hasBody && !req.is('application/json') && !image) throw UnsupportedMediaType()
		next()
	})
	// El MCP va antes: lee su cuerpo (imágenes en base64) después de autenticar.
	if (c.oauth) app.use(MCP_PATH, mcpRoutes(c, c.oauth))
	// Las plantillas pueden llevar imágenes: /displays acepta hasta el tope configurable; el resto, 32kb.
	// Va antes del general: express.json no vuelve a leer un cuerpo ya leído.
	app.use(['/api/v1/displays', '/api/v1/library'], express.json({ limit: c.env.DISPLAY_MAX_TEMPLATE_BYTES }))
	app.use(express.json({ limit: '32kb' }))

	const api = express.Router()
	api.get('/health', async (_req, res) => {
		const checks = {
			postgres: () => c.pool.query('select 1'),
			mongo: () => c.mongo.command({ ping: 1 }),
			redis: () => c.redis.ping(),
		}
		const results = await Promise.allSettled(Object.values(checks).map((check) => within(check())))
		const failed = Object.keys(checks).filter((_, i) => results[i]?.status === 'rejected')
		if (failed.length) return res.status(503).json({ status: 'error', failed })
		res.json({ status: 'ok' })
	})
	// Contrato MetaDisplay, público: lo leen el firmware, la página /contrato y el MCP (docs/metadisplay/README.md).
	api.get('/contract/:file', (req, res) => {
		const file = req.params.file as ContractFile
		if (!CONTRACT_FILES.includes(file)) throw NotFound('Contrato')
		res
			.type('json')
			.send(
				contractJson(
					file,
					c.env.PUBLIC_URL ?? `${req.protocol}://${req.get('host')}`,
					c.env.DISPLAY_MAX_TEMPLATE_BYTES,
				),
			)
	})
	// El contrato 2 (MDP2). Los /contract/*.json de arriba son el 1.x, histórico.
	const sendV2 = (file: string, res: Response) => {
		const doc = contractV2(file)
		if (!doc) throw NotFound('Contrato')
		res.type(doc.mimeType).send(doc.text)
	}
	api.get('/contract/v2/:file', (req, res) => sendV2(req.params.file, res))
	api.get('/contract/v2/fonts/:file', (req, res) => sendV2(`fonts/${req.params.file}`, res))
	// 2.4 (§3.1): la placa se registra sin sesión y su Bearer no es un token de API: va antes de `authenticate`.
	api.use('/enroll', enrollRoutes(c))
	// Después de /health: el healthcheck no depende de Redis para resolver el actor.
	api.use(authenticate(c))
	// Resto de la API (§9): 300 por minuto por actor, o por IP si es anónimo.
	api.use(
		rateLimit(c.redis, {
			name: 'api',
			windowSec: 60,
			max: 300,
			key: ({ actor, ip }) => (actor.kind === 'user' ? actor.userId : actor.kind === 'token' ? actor.tokenId : `${ip}`),
		}),
	)
	api.use('/auth', authRoutes(c))
	api.use('/tokens', tokenRoutes(c))
	api.use('/claims', claimRoutes(c))
	api.use(liveRoutes(c))
	api.use(deviceRoutes(c))
	api.use(telemetryRoutes(c))
	api.use(scheduleRoutes(c))
	api.use(sharingRoutes(c)) // antes: anota en la actividad lo que el dueño cambia en una pantalla compartida
	api.use('/displays', displayRoutes(c))
	api.use(communityRoutes(c))
	if (c.oauth) api.use('/oauth', oauthConsentRoutes(c.oauth.consent))

	app.use('/api/v1', api)
	app.use('/api', () => {
		throw NotFound('Recurso')
	})
	app.use(errorHandler)
	return app
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- Express solo trata como handler de error a los de 4 parámetros
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
	if (err instanceof AppError)
		return res.status(err.status).json({ error: err.code, message: err.message, issues: err.issues })
	if (err instanceof ZodError) return res.status(400).json({ error: 'validation', issues: err.issues })
	// body-parser lanza http-errors 4xx con `expose` (JSON mal formado, cuerpo > 32kb): son culpa del cliente, no 500.
	if (err instanceof Error && 'expose' in err && err.expose && 'status' in err && typeof err.status === 'number') {
		// Mismo código que una plantilla que no cabe (DISENO §3), para que la web lo explique igual.
		const tooLarge = 'type' in err && err.type === 'entity.too.large'
		// §14: el 413 también es un `issue` con `path`
		const issues = tooLarge ? [{ path: '', code: 'limit', message: err.message, hint: 'Reduce el cuerpo' }] : undefined
		return res
			.status(err.status)
			.json({ error: tooLarge ? 'message_too_large' : 'invalid_body', message: err.message, issues })
	}
	req.log.error({ err }, 'error no controlado')
	res.status(500).json({ error: 'internal', message: 'Error interno' })
}
