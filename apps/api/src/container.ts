import type { DisplayEventHooks } from './modules/displays/domain/ports'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { MongoClient } from 'mongodb'
import { createClient } from 'redis'
import { hkdfSync } from 'node:crypto'
import type { Logger } from 'pino'
import type { Env } from './config/env'
import { ensureMongo } from './db/mongo'
import { makeCipher, makeTokenHasher } from './shared/crypto'
import { makeAccount } from './modules/auth/application/account'
import { Login } from './modules/auth/application/login'
import { Logout } from './modules/auth/application/logout'
import { Me } from './modules/auth/application/me'
import { Register } from './modules/auth/application/register'
import { makePgUserRepository } from './modules/auth/infrastructure/pg-user-repository'
import { makeRedisSessionStore } from './modules/auth/infrastructure/redis-session-store'
import { CreateToken } from './modules/tokens/application/create-token'
import { ListTokens } from './modules/tokens/application/list-tokens'
import { RevokeToken } from './modules/tokens/application/revoke-token'
import { VerifyToken } from './modules/tokens/application/verify-token'
import { makePgTokenRepository } from './modules/tokens/infrastructure/pg-token-repository'
import { CreateDevice } from './modules/devices/application/create-device'
import { DeleteDevice } from './modules/devices/application/delete-device'
import { GetDataKey } from './modules/devices/application/get-data-key'
import { GetDevice } from './modules/devices/application/get-device'
import { GetState } from './modules/devices/application/get-state'
import { ListDevices } from './modules/devices/application/list-devices'
import { ListEvents } from './modules/devices/application/list-events'
import { ListPublicDevices } from './modules/devices/application/list-public-devices'
import { makeOnDeviceChanged } from './modules/devices/application/on-device-changed'
import { DeleteDataKey, PatchData } from './modules/devices/application/patch-data'
import { PatchDevice } from './modules/devices/application/patch-device'
import { SetState } from './modules/devices/application/set-state'
import { ToggleState } from './modules/devices/application/toggle-state'
import { makeMongoDeviceEventLog } from './modules/devices/infrastructure/mongo-device-event-log'
import { makePgDeviceRepository } from './modules/devices/infrastructure/pg-device-repository'
import { makeRedisDeviceCache } from './modules/devices/infrastructure/redis-device-cache'
import { makeRedisDeviceEventBus } from './modules/devices/infrastructure/redis-device-event-bus'
import { CreateDisplay } from './modules/displays/application/create-display'
import { DeleteDisplay } from './modules/displays/application/delete-display'
import { DeleteTemplate } from './modules/displays/application/delete-template'
import { GetDisplay } from './modules/displays/application/get-display'
import { ListDisplays } from './modules/displays/application/list-displays'
import { ListEvents as ListDisplayEvents } from './modules/displays/application/list-events'
import { ListTemplates } from './modules/displays/application/list-templates'
import { PatchData as PatchDisplayData } from './modules/displays/application/patch-data'
import { PatchDisplay } from './modules/displays/application/patch-display'
import { PutData } from './modules/displays/application/put-data'
import { PutTemplate } from './modules/displays/application/put-template'
import { PutTemplateById } from './modules/displays/application/put-template-by-id'
import { SendCommand } from './modules/displays/application/send-command'
import {
	DeleteAsset,
	DeleteUnusedAssets,
	UpdateAsset,
	GetAsset,
	ListAssets,
	PreviewAsset,
	UploadAsset,
} from './modules/displays/application/mdp2/assets'
import {
	ListDeviceEvents,
	ReceiveAlert,
	ReceiveEvent,
	SendCmd,
	SendEvent,
} from './modules/displays/application/mdp2/events'
import {
	GetDisplayV2,
	PutTemplateV2,
	SetTemplateEnabled,
	ValidateTemplateV2,
} from './modules/displays/application/mdp2/template'
import { SetVars } from './modules/displays/application/mdp2/vars'
import { GetConstants, PutConstants } from './modules/displays/application/mdp2/constants'
import { GetDisplayState } from './modules/displays/application/mdp2/state'
import { EditTemplateV2 } from './modules/displays/application/mdp2/edit'
import { CreateDisplayToken } from './modules/displays/application/create-display-token'
import { PreviewDisplay } from './modules/displays/application/mdp2/preview'
import {
	ListActions,
	ListDeliveries,
	ListHooks,
	makeActionDispatcher,
	PutActions,
	PutHooks,
	TestAction,
} from './modules/displays/application/mdp2/actions'
import { PressButton, ResetDisplay } from './modules/displays/application/mdp2/control'
import { GetDisplayDocs, GetTemplateDocs, PutTemplateDocs } from './modules/displays/application/mdp2/docs'
import { makePgDisplayActionRepository } from './modules/displays/infrastructure/pg-display-action-repository'
import { makePgDisplayDocsRepository } from './modules/displays/infrastructure/pg-display-docs-repository'
import { makeRedisDeliveryLog } from './modules/displays/infrastructure/redis-delivery-log'
import { announcing, makeLive } from './modules/live/live'
import { makeUiBus } from './modules/live/ui-bus'
import { makeEnrollment } from './modules/enrollment/enrollment'
import { webhookSender } from './modules/displays/infrastructure/webhook-sender'
import { makeMongoDisplayEventLog } from './modules/displays/infrastructure/mongo-display-event-log'
import { makePgDisplayRepository } from './modules/displays/infrastructure/pg-display-repository'
import { makeRedisDisplayOutbox } from './modules/displays/infrastructure/redis-display-outbox'
import { makeRedisDisplayPresence } from './modules/displays/infrastructure/redis-display-presence'
import { makePgDisplayAssetRepository } from './modules/displays/infrastructure/pg-display-asset-repository'
import { makeRedisDisplayState } from './modules/displays/infrastructure/redis-display-state'
import {
	makeWorkerImageConverter,
	makeWorkerPreviewRenderer,
} from './modules/displays/infrastructure/worker-image-converter'
import { IngestTelemetry } from './modules/telemetry/application/ingest-telemetry'
import { QueryTelemetry } from './modules/telemetry/application/query-telemetry'
import { makeMongoTelemetryRepository } from './modules/telemetry/infrastructure/mongo-telemetry-repository'
import { OAuthConsent } from './modules/oauth/application/consent'
import { CreateSchedule, DeleteSchedule, ListSchedules, PatchSchedule } from './modules/schedules/application/schedules'
import { makeGallery } from './modules/community/gallery'
import { makeLibrary } from './modules/community/library'
import { makePlaza } from './modules/community/plaza'
import { makeLinks, type Links } from './modules/sharing/links'
import { makeRooms } from './modules/sharing/rooms'
import { makeSharing } from './modules/sharing/sharing'
import { RunDueSchedules } from './modules/schedules/application/run-due-schedules'
import { makePgScheduleRepository } from './modules/schedules/infrastructure/pg-schedule-repository'
import { makeOAuthProvider } from './modules/oauth/application/provider'
import { makePgOAuthRepository } from './modules/oauth/infrastructure/pg-oauth-repository'
import { makeRedisOAuthStore } from './modules/oauth/infrastructure/redis-oauth-store'

// Relativa a este archivo, no al cwd: vale igual desde src/container.ts que desde dist/main.js.
const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url))

export async function createContainer(env: Env, logger: Logger) {
	const pool = new pg.Pool({ connectionString: env.DATABASE_URL })
	// Sin listener, el error de un cliente inactivo (p. ej. PG reiniciado) tumba el proceso.
	pool.on('error', (err) => logger.error({ err }, 'postgres'))
	const db = drizzle({ client: pool })
	await migrate(db, { migrationsFolder })

	const mongoClient = await new MongoClient(env.MONGO_URL).connect()
	const mongo = mongoClient.db(env.MONGO_DB)
	await ensureMongo(mongo)

	const redis = createClient({ url: env.REDIS_URL })
	// Igual que en pg: node-redis emite 'error' al reconectar y sin listener el proceso cae.
	redis.on('error', (err) => logger.error({ err }, 'redis'))
	await redis.connect()
	// Conexión aparte para el bus: en modo subscribe una conexión no acepta otros comandos.
	const sub = redis.duplicate()
	sub.on('error', (err) => logger.error({ err }, 'redis sub'))
	await sub.connect()

	const users = makePgUserRepository(db)
	const sessions = makeRedisSessionStore(redis, env.SESSION_TTL_SECONDS)
	const repo = makePgTokenRepository(db)
	const hasher = makeTokenHasher(env.TOKEN_PEPPER)

	const deviceRepo = makePgDeviceRepository(db)
	const cache = makeRedisDeviceCache(redis)
	const bus = makeRedisDeviceEventBus(redis, sub)
	const eventLog = makeMongoDeviceEventLog(mongo)
	const onChanged = makeOnDeviceChanged({ cache, bus, eventLog, logger })
	const getDevice = new GetDevice({ repo: deviceRepo, cache })
	const telemetryRepo = makeMongoTelemetryRepository(mongo)

	// Tiempo real hacia la web (2.4 §7): un canal Redis por dueño. `outbox` avisa además de los cambios de plantilla y variables.
	const ui = makeUiBus(redis, sub)
	const displayRepo = makePgDisplayRepository(db)
	const presence = makeRedisDisplayPresence(redis)
	const dd = {
		repo: displayRepo,
		presence,
		outbox: announcing(makeRedisDisplayOutbox(redis, sub), { db, repo: displayRepo, ui, logger }),
		eventLog: makeMongoDisplayEventLog(mongo),
		maxMessageBytes: env.DISPLAY_MAX_TEMPLATE_BYTES,
		ui,
	}
	const live = makeLive({ db, repo: displayRepo, presence, logger })
	await ui.subscribe((ownerId, event) => live.dispatch(ownerId, event))
	// MDP2 (contrato 2.0). La clave que cifra los secretos de las acciones se deriva del pepper: sin otra variable de entorno.
	const setVars = new SetVars(dd)
	const wd = {
		repo: dd.repo,
		actions: makePgDisplayActionRepository(db),
		sender: webhookSender,
		cipher: makeCipher(Buffer.from(hkdfSync('sha256', env.TOKEN_PEPPER, '', 'mdp2-webhooks', 32)).toString('base64')),
	}
	const deliveries = makeRedisDeliveryLog(redis)
	const late: { links?: Links } = {}
	const dispatcher = makeActionDispatcher({ ...wd, setVars, redis, logger, deliveries, ui })
	const d2 = {
		...dd,
		assets: makePgDisplayAssetRepository(db),
		docs: makePgDisplayDocsRepository(db),
		state: makeRedisDisplayState(redis),
		// las acciones HTTP de la pantalla y, después, los enlaces con otras pantallas (que se crean más abajo)
		hooks: {
			dispatch(display, event) {
				dispatcher.dispatch(display, event)
				late.links?.forward(display, event).catch((err) => logger.warn({ err, displayId: display.id }, 'enlace'))
			},
		} satisfies DisplayEventHooks,
		converter: makeWorkerImageConverter(),
	}

	const od = { repo: makePgOAuthRepository(db), store: makeRedisOAuthStore(redis), hasher }

	const createToken = new CreateToken({ repo, hasher })
	const verifyToken = new VerifyToken({ repo, redis, hasher })
	const deleteDisplay = new DeleteDisplay({ ...dd, redis })
	const deleteDevice = new DeleteDevice({ repo: deviceRepo, cache, eventLog, redis, logger })
	const enrollment = makeEnrollment({
		db,
		redis,
		repo: dd.repo,
		presence,
		outbox: dd.outbox,
		ui,
		tokens: { create: createToken, verify: verifyToken, repo },
		cipher: wd.cipher,
		unlink: deleteDisplay,
	})

	// Compartidos con los programas, que actúan por los mismos casos de uso que la API
	const setState = new SetState({ repo: deviceRepo, onChanged })
	const toggle = new ToggleState({ repo: deviceRepo, onChanged })
	const sendCommand = new SendCommand(dd)
	const sd = { repo: makePgScheduleRepository(db), devices: deviceRepo, displays: dd.repo }

	const library = makeLibrary({ db, ...d2 })

	// Compartir: los invitados actúan por estos mismos casos de uso, en nombre del dueño y tras comprobar su permiso
	const sharing = makeSharing({
		db,
		...d2,
		library,
		patch: new PatchDisplay(dd),
		setVars,
		sendEvent: new SendEvent(d2),
		putTemplate: new PutTemplateV2(d2),
	})
	const rooms = makeRooms({ db, repo: dd.repo, setVars, sendEvent: new SendEvent(d2), logger })
	const linked = makeLinks({ db, repo: dd.repo, redis, setVars, sendEvent: new SendEvent(d2), logger })
	late.links = linked

	return {
		env,
		logger,
		pool,
		db,
		mongoClient,
		mongo,
		redis,
		auth: {
			sessions,
			register: new Register({ users, sessions }),
			login: new Login({ users, sessions }),
			logout: new Logout({ sessions }),
			me: new Me({ users }),
			account: makeAccount({ db, mongo, redis, deleteDisplay, deleteDevice }),
		},
		tokens: {
			create: createToken,
			list: new ListTokens({ repo }),
			revoke: new RevokeToken({ repo, redis, outbox: dd.outbox }),
			verify: verifyToken,
		},
		devices: {
			bus,
			create: new CreateDevice({ repo: deviceRepo, onChanged }),
			get: getDevice,
			list: new ListDevices({ repo: deviceRepo }),
			listPublic: new ListPublicDevices({ repo: deviceRepo }),
			getState: new GetState({ repo: deviceRepo, cache }),
			setState,
			toggle,
			patch: new PatchDevice({ repo: deviceRepo, onChanged }),
			patchData: new PatchData({ repo: deviceRepo, onChanged }),
			deleteDataKey: new DeleteDataKey({ repo: deviceRepo, onChanged }),
			getDataKey: new GetDataKey({ get: getDevice }),
			listEvents: new ListEvents({ get: getDevice, eventLog }),
			delete: deleteDevice,
		},
		// MetaDisplay (docs/metadisplay/DISENO.md). repo/presence/outbox/eventLog los usa también /ws/device.
		displays: {
			...dd,
			create: new CreateDisplay(dd),
			list: new ListDisplays(dd),
			get: new GetDisplay(dd),
			patch: new PatchDisplay(dd),
			delete: deleteDisplay,
			putTemplate: new PutTemplate(dd),
			putTemplateById: new PutTemplateById(dd),
			listTemplates: new ListTemplates(dd),
			deleteTemplate: new DeleteTemplate(dd),
			putData: new PutData(dd),
			patchData: new PatchDisplayData(dd),
			listEvents: new ListDisplayEvents(dd),
			sendCommand,
			createToken: new CreateDisplayToken({ ...dd, redis, logger, tokens: createToken }),
			v2: {
				assets: d2.assets,
				state: d2.state,
				receiveEvent: new ReceiveEvent(d2),
				receiveAlert: new ReceiveAlert(d2),
				get: new GetDisplayV2(d2),
				putTemplate: new PutTemplateV2(d2),
				validate: new ValidateTemplateV2(d2),
				preview: new PreviewDisplay({ ...d2, redis, renderer: makeWorkerPreviewRenderer() }),
				setVars,
				getState: new GetDisplayState({ ...d2, redis }),
				getConstants: new GetConstants(d2),
				putConstants: new PutConstants(d2),
				editTemplate: new EditTemplateV2(d2),
				listHooks: new ListHooks(wd),
				putHooks: new PutHooks(wd),
				listActions: new ListActions(wd),
				putActions: new PutActions(wd),
				testAction: new TestAction({ repo: dd.repo, dispatcher }),
				listDeliveries: new ListDeliveries({ repo: dd.repo, deliveries }),
				press: new PressButton({ ...dd, redis }),
				reset: new ResetDisplay({ ...dd, redis, unlink: deleteDisplay, logger }),
				getDocs: new GetDisplayDocs(d2),
				getTemplateDocs: new GetTemplateDocs(d2),
				putTemplateDocs: new PutTemplateDocs(d2),
				deleteUnusedAssets: new DeleteUnusedAssets(d2),
				sendEvent: new SendEvent(d2),
				sendCmd: new SendCmd(d2),
				listEvents: new ListDeviceEvents(d2),
				uploadAsset: new UploadAsset(d2),
				listAssets: new ListAssets(d2),
				getAsset: new GetAsset(d2),
				previewAsset: new PreviewAsset(d2),
				deleteAsset: new DeleteAsset(d2),
				updateAsset: new UpdateAsset(d2),
				setTemplateEnabled: new SetTemplateEnabled(d2),
			},
		},
		// OAuth y MCP (docs/MCP.md): sin PUBLIC_URL no hay issuer, así que no se montan.
		oauth: env.PUBLIC_URL
			? {
					publicUrl: env.PUBLIC_URL,
					provider: makeOAuthProvider({ ...od, publicUrl: env.PUBLIC_URL }),
					consent: new OAuthConsent(od),
				}
			: null,
		schedules: {
			list: new ListSchedules(sd),
			create: new CreateSchedule(sd),
			patch: new PatchSchedule(sd),
			delete: new DeleteSchedule(sd),
			runDue: new RunDueSchedules({ repo: sd.repo, setState, toggle, sendCommand, logger }),
		},
		telemetry: {
			ingest: new IngestTelemetry({ get: getDevice, repo: telemetryRepo }),
			query: new QueryTelemetry({ get: getDevice, repo: telemetryRepo }),
		},
		enrollment,
		live,
		sharing,
		rooms,
		links: linked,
		community: { library, gallery: makeGallery({ db, library, env }), plaza: makePlaza({ db }) },
		close: async () => {
			live.close()
			await Promise.allSettled([pool.end(), mongoClient.close(), redis.close(), sub.close()])
		},
	}
}

export type Container = Awaited<ReturnType<typeof createContainer>>
