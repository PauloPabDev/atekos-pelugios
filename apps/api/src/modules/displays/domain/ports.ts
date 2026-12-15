import type {
	DisplayCommand,
	DisplayEvent,
	DisplayInfo,
	DisplayServerMessage,
	DisplayTemplate,
	DisplayValues,
} from '@atekos/shared'
import type {
	ACTION_METHODS,
	ActionBody,
	ActionDelivery,
	AlertAckMessage,
	AlertMessage,
	ClientMessage,
	EncodedAsset,
	PressCmd,
	ResetCmd,
	Scalar,
	ServerMessage,
	StateMessage,
	StreamEvent,
	TemplateV2,
	Vars,
} from '@atekos/shared/v2'

type Hello = Extract<ClientMessage, { type: 'hello' }>

/** Algo que la pantalla no pudo cargar (o no se le pudo mandar): lo ve el dueño en `info.problems`. */
export type SyncProblem = { code: string; message: string }

/** Ficha de una pantalla MDP2: su último `hello`, ampliado con `info`. */
export type Mdp2Info = Pick<Hello, 'fw' | 'boot' | 'display' | 'caps' | 'limits' | 'board' | 'mem'> & {
	protocol: 2
	receivedAt: string
	problems?: SyncProblem[]
	heap?: number
	uptime?: number
	errors?: number
	fps?: number
	rssi?: number
}

/** Constantes por pantalla (§18.8): el servidor las mezcla en las `vars` que envía. */
export type Constants = Record<string, string | number | boolean>

/** El último `state` que mandó la pantalla (§18.10) y cuándo llegó. */
export type LastState = { state: StateMessage; at: string }

/** Fila de `displays` con las fechas en ISO. `hardwareId` es el `deviceId` público ('md-34B7DA01ABCD'). */
export type DisplayRecord = {
	id: string
	ownerId: string
	hardwareId: string
	name: string
	protocol: 1 | 2
	activeTemplateId: string
	values: Vars
	constants: Constants
	info: DisplayInfo | Mdp2Info | null
	lastSeenAt: string | null
	createdAt: string
	updatedAt: string
}

/** Una pantalla recién guardada con la plantilla activa: `prunedVars` = variables que la nueva ya no declara (§8.4). */
export type SavedDisplay = DisplayRecord & { prunedVars: string[] }

export type TemplateV2Record = {
	template: TemplateV2
	version: number
	rev: string
	enabled: boolean
	libraryId?: string | null
}

export interface DisplayRepository {
	/**
	 * Inserta la pantalla y `template` como su plantilla activa, en una transacción. null si el hardwareId ya existe.
	 * Con `maxPerOwner`, 422 `quota_exceeded` si el dueño ya tiene esas pantallas.
	 */
	create(
		d: { ownerId: string; hardwareId: string; name: string; protocol: 1 | 2 },
		template: DisplayTemplate | TemplateV2,
		opts?: { maxPerOwner?: number },
	): Promise<DisplayRecord | null>
	findById(id: string): Promise<DisplayRecord | null>
	/** `hardwareId` ya normalizado con DisplayHardwareId. */
	findByHardwareId(hardwareId: string): Promise<DisplayRecord | null>
	/** Por `createdAt` ascendente. */
	listByOwner(ownerId: string): Promise<DisplayRecord[]>
	findTemplate(displayId: string, templateId: string): Promise<DisplayTemplate | null>
	/** Por `templateId`. */
	listTemplates(displayId: string): Promise<DisplayTemplate[]>
	/** Inserta o sube de versión. 409 `version_not_incremented` si ya existe con una versión ≥. */
	upsertTemplate(displayId: string, t: DisplayTemplate): Promise<void>
	/** 409 si es la activa; 404 si no existe. */
	deleteTemplate(displayId: string, templateId: string): Promise<void>
	/** Activa una plantilla guardada y la devuelve. 422 `template_not_found` si no existe. */
	setActive(displayId: string, templateId: string): Promise<{ display: SavedDisplay; template: DisplayTemplate }>
	// Escrituras atómicas (UPDATE … RETURNING). Lanzan NotFound si la pantalla ya no existe.
	rename(id: string, name: string): Promise<DisplayRecord>
	replaceValues(id: string, values: DisplayValues): Promise<DisplayRecord>
	/** Merge superficial (jsonb ||). 422 `invalid_data` si el resultado pasa de 64 claves. */
	mergeValues(id: string, patch: DisplayValues): Promise<DisplayRecord>
	/** Último contacto de la placa (ahora) y, si llega, su ficha. No toca `updatedAt`: no es un cambio del dueño. */
	seen(id: string, info?: DisplayInfo | Mdp2Info): Promise<void>
	/** Borra la pantalla y devuelve los hashes de sus tokens ligados (caen en cascada). */
	delete(id: string): Promise<string[]>

	// ---------- MDP2 ----------
	/** Por `templateId`. */
	listTemplatesV2(displayId: string): Promise<TemplateV2Record[]>
	/**
	 * Guarda (versión + 1) y activa. 422 `quota_exceeded` si sería una plantilla más de `max`.
	 * Con `ifVersion` es una edición: 409 si la guardada ya no está en esa versión, y no cambia cuál es la activa.
	 * Con `activate: false` solo se guarda (subir varias sin que la pantalla salte de una a otra).
	 */
	saveTemplateV2(
		displayId: string,
		template: TemplateV2,
		max: number,
		ifVersion?: number,
		activate?: boolean,
		libraryId?: string,
	): Promise<SavedDisplay>
	/** 409 al desactivar la activa; 404 si no existe. */
	setTemplateEnabled(displayId: string, templateId: string, enabled: boolean): Promise<void>
	/** Lee y escribe los valores con la fila bloqueada: dos escrituras a la vez no se pisan. */
	updateValues(id: string, fn: (current: Vars) => Vars): Promise<DisplayRecord>
	setConstants(id: string, constants: Constants): Promise<DisplayRecord>
	/** 2.4 (§1): sha256 del secreto de la placa (enrolment); null si no se vinculó por enrolment. */
	secretHash(id: string): Promise<string | null>
	setSecretHash(id: string, hash: string | null): Promise<void>
}

export type AssetMeta = Omit<EncodedAsset, 'data'> & { id: string; updatedAt: string; enabled?: boolean }
export type StoredAsset = AssetMeta & { data: Buffer }
export type AssetQuota = { count: number; displayBytes: number; userBytes: number }

export interface DisplayAssetRepository {
	/** Por id. */
	list(displayId: string): Promise<AssetMeta[]>
	find(displayId: string, assetId: string): Promise<StoredAsset | null>
	/** Inserta o sustituye; las cuotas se comprueban con el dueño bloqueado. 422/413 `quota_exceeded`. */
	put(ownerId: string, displayId: string, asset: Omit<StoredAsset, 'updatedAt'>, quota: AssetQuota): Promise<AssetMeta>
	/** false si no existía. */
	delete(displayId: string, assetId: string): Promise<boolean>
	/** Activarla vuelve a comprobar la cuota. false si no existía. */
	setEnabled(ownerId: string, displayId: string, assetId: string, enabled: boolean, quota: AssetQuota): Promise<boolean>
	/** false si no existía; 409 si el id nuevo ya está cogido. */
	rename(displayId: string, assetId: string, newId: string): Promise<boolean>
}

/** PNG/JPEG → asset de MDP2 (§10.4), fuera del event loop. */
export interface ImageConverter {
	/** `ownerId`: 429 si ese usuario ya tiene demasiados trabajos pesados en curso (también en `render`). */
	convert(ownerId: string, file: Buffer, opts: ConvertOptions): Promise<EncodedAsset>
}
export type ConvertOptions = {
	frames: number
	fit: 'contain' | 'cover' | 'stretch'
	w?: number | undefined
	h?: number | undefined
}

/** Estado efímero por pantalla (Redis, hash `mdp2:{id}`). */
export interface DisplayDeviceState {
	/** Generación de una conexión nueva: las anteriores (menores) se cierran. */
	nextGeneration(displayId: string): Promise<number>
	/** Reintento de un evento ya procesado: mismo `boot` e `id` ≤ último. */
	isDuplicate(displayId: string, boot: number, eventId: number): Promise<boolean>
	markEvent(displayId: string, boot: number, eventId: number): Promise<void>
	/** false si hoy ya se guardaron `max` eventos de esta pantalla. */
	takeEventSlot(displayId: string, max: number): Promise<boolean>
	saveState(displayId: string, state: StateMessage): Promise<void>
	lastState(displayId: string): Promise<LastState | null>
}

/** Se llama al aceptar un evento (o una alerta, como `alert:<code>`) nuevo y antes de su `ack`: solo encola (nunca espera a la entrega) y no lanza. */
export interface DisplayEventHooks {
	dispatch(display: DisplayRecord, event: DeviceEvent): void
}

/** Acción HTTP guardada (§5.3). Los secretos van cifrados y no salen de aquí. */
export type StoredAction = {
	id: string
	position: number
	on: string
	name: string
	enabled: boolean
	method: (typeof ACTION_METHODS)[number]
	url: string
	query?: Record<string, string> | undefined
	headers?: Record<string, string> | undefined
	/** Sin `body`, los métodos con cuerpo envían el JSON `{display,name,data,id,ts}` de los webhooks. */
	body?: ActionBody | undefined
	authType: 'none' | 'bearer' | 'header'
	authName?: string | undefined
	authSecretEnc?: string | undefined
	sign: boolean
	signSecretEnc?: string | undefined
	applyResponseVars: boolean
}

export interface DisplayActionRepository {
	/** Por posición. */
	list(displayId: string): Promise<StoredAction[]>
	/** Sustituye la lista entera, con la pantalla bloqueada. */
	replace(displayId: string, actions: StoredAction[]): Promise<void>
}

/** Una petición HTTPS saliente a una URL elegida por un usuario, con guardia SSRF. */
export interface WebhookSender {
	/** false si la URL no vale o su nombre no resuelve solo a direcciones públicas. */
	allows(url: string): Promise<boolean>
	/** Cuerpo de una respuesta 2xx; lanza en cualquier otro caso (`HttpStatusError` si respondió). */
	request(method: string, url: string, headers: Record<string, string>, body?: string): Promise<{ status: number; body: Buffer }>
	post(url: string, headers: Record<string, string>, body: string): Promise<Buffer>
}

/** Registro de entregas (últimas 20 por pantalla). */
export interface DeliveryLog {
	record(displayId: string, delivery: ActionDelivery): Promise<void>
	list(displayId: string): Promise<ActionDelivery[]>
}

/** Instrucciones largas de una plantilla (§9), ligadas al id de la plantilla y no a su versión. */
export interface DisplayDocsRepository {
	get(displayId: string, templateId: string): Promise<{ instructions: string; updatedAt: string } | null>
	/** Vacío = borra. */
	set(displayId: string, templateId: string, instructions: string): Promise<{ updatedAt: string | null }>
}

/** Tiempo real hacia la web (§7): un canal Redis por dueño. */
export interface UiPublisher {
	publish(ownerId: string, event: StreamEvent): Promise<void>
}

/** Dibuja una plantilla ya validada sin placa (renderizador de referencia) y devuelve un PNG. */
export interface DisplayPreviewRenderer {
	render(input: {
		ownerId: string
		template: TemplateV2
		vars: Vars
		deviceId: string // para $id y $uid
		assets: StoredAsset[]
		t?: number | undefined // ms desde la carga
		rot?: 0 | 90 | 180 | 270 | undefined
		scale?: number | undefined // ampliación entera (vecino más próximo)
	}): Promise<Buffer>
}

/** Una alerta de la placa (§5.1); `data` como pares, igual que los eventos. */
export type DeviceAlert = Pick<AlertMessage, 'id' | 'code' | 'level' | 'msg'> & { data: [string, Scalar][]; boot: number }
export type NewDeviceAlert = DeviceAlert & { displayId: string; ownerId: string }

/** `data` como pares: así ninguna clave de la pantalla llega a ser una clave de Mongo. */
export type DeviceEvent = { name: string; data: [string, Scalar][]; id: number; boot: number }
export type NewDeviceEvent = DeviceEvent & { displayId: string; ownerId: string }

/** ZSET `dpres:{displayId}` (DISENO §2): conexiones vivas del dispositivo en cualquier instancia. */
export interface DisplayPresence {
	add(displayId: string, connId: string): Promise<void>
	/** Igual que add: cada latido alarga la vida de la conexión. */
	renew(displayId: string, connId: string): Promise<void>
	remove(displayId: string, connId: string): Promise<void>
	isOnline(displayId: string): Promise<boolean>
	/** Desde cuándo está conectada (la última conexión), o null. */
	since(displayId: string): Promise<string | null>
}

/** `press` y `reset` son de 2.4 (caps.ext ≥ 2). */
export type Mdp2Cmd = Extract<ServerMessage, { type: 'cmd' }> | PressCmd | ResetCmd
/** Todo lo que el servidor puede mandar a una placa MDP2. */
export type OutMessage = ServerMessage | PressCmd | ResetCmd | AlertAckMessage

/** Lo que una conexión MDP2 tiene que hacer: carga de la BD lo que toque y lo envía por su propia cola. */
export type Mdp2Signal =
	| { kind: 'resync' }
	| { kind: 'vars'; keys: string[] | null } // null = todas (`vars replace`)
	| { kind: 'event'; name: string; v?: Vars | undefined }
	| { kind: 'cmd'; cmd: Mdp2Cmd }

/** `close` termina los sockets de la pantalla (borrado, token revocado u otra conexión: las de generación < `before`). */
export type DisplayOutMessage = DisplayServerMessage | { type: 'close'; reason?: string; before?: number } | Mdp2Signal

/** Canal `display-out`: cada instancia entrega a sus sockets los mensajes de las pantallas que tiene conectadas. */
export interface DisplayOutbox {
	publish(displayId: string, message: DisplayOutMessage): Promise<void>
	subscribe(fn: (displayId: string, message: DisplayOutMessage) => void): Promise<void>
}

export type NewTouchEvent = Omit<DisplayEvent, 'ts'> & { displayId: string; ownerId: string }
export type NewCommandEvent = {
	displayId: string
	ownerId: string
	command: DisplayCommand | Mdp2Cmd | { type: 'token.create'; tokenId: string; prefix: string }
	actor: { kind: 'user' | 'token'; id: string }
}

/** Colección time-series `display_events`; `ts` lo pone el adaptador al guardar. */
export interface DisplayEventLog {
	appendTouch(e: NewTouchEvent): Promise<void>
	/** Solo toques, más reciente primero. */
	listTouches(displayId: string, limit: number): Promise<DisplayEvent[]>
	appendCommand(e: NewCommandEvent): Promise<void>
	appendDeviceEvent(e: NewDeviceEvent): Promise<void>
	/** Eventos MDP2, más reciente primero. */
	listDeviceEvents(displayId: string, limit: number): Promise<(DeviceEvent & { ts: string })[]>
	appendDeviceAlert(e: NewDeviceAlert): Promise<void>
	/** Alertas MDP2, más reciente primero. */
	listDeviceAlerts(displayId: string, limit: number): Promise<(DeviceAlert & { ts: string })[]>
}
