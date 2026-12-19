import { ApiError } from '@atekos/shared'
import type {
	ApiToken,
	CreateDeviceInput,
	CreatedApiToken,
	CreateDisplayInput,
	CreateScheduleInput,
	CreateTokenInput,
	Device,
	DeviceEvent,
	Display,
	LibraryDetail,
	Link,
	LinkInput,
	LinkKind,
	LinkPatchInput,
	LibraryItem,
	Plaza,
	Publication,
	PublicationDetail,
	PublishInput,
	Review,
	DisplayCommand,
	DisplayDetail,
	DisplayEvent,
	DisplayTemplate,
	DisplayValues,
	LoginInput,
	OAuthDecision,
	OAuthGrant,
	OAuthRequestInfo,
	Scope,
	PatchDataInput,
	PatchDeviceInput,
	PatchDisplayInput,
	PatchScheduleInput,
	RegisterInput,
	Schedule,
	Members,
	Permission,
	Room,
	RoomDetail,
	SharedAssets,
	SharedList,
	SharedView,
	TelemetryReading,
	User,
} from '@atekos/shared'
import { encodeAsset } from '@atekos/shared/v2'
import type {
	AssetInput,
	ClaimInfo,
	DisplaySummary,
	Scalar,
	StateMessage,
	TemplateV2,
	ValidateOptions,
	VarsValue,
} from '@atekos/shared/v2'

// Respuesta no-2xx de la API; `body` tiene la forma { error, message? } de §6
export class HttpError extends Error {
	status: number
	body: ApiError
	constructor(status: number, body: ApiError) {
		super(body.message ?? body.error)
		this.status = status
		this.body = body
	}
}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
	const file = body instanceof Blob // una imagen va tal cual; lo demás, en JSON
	const res = await fetch(`/api/v1${path}`, {
		method,
		credentials: 'same-origin',
		headers: body === undefined ? {} : { 'content-type': file ? body.type : 'application/json' },
		body: body === undefined ? undefined : file ? body : JSON.stringify(body),
	})
	const text = await res.text()
	let json: unknown
	try {
		json = text ? JSON.parse(text) : undefined
	} catch {
		// cuerpo que no es JSON (p. ej. un 502 en HTML del proxy)
	}
	if (!res.ok) {
		const err = ApiError.safeParse(json)
		throw new HttpError(res.status, err.success ? err.data : { error: `http_${res.status}` })
	}
	return json as T
}

type IssueLike = { path?: readonly PropertyKey[] | string; message?: string; hint?: string }

// Issues de zod o de MetaDisplay 2 (path como texto y con pista), uno por línea: «elements.0.x: …»
export const issueLines = (issues: readonly IssueLike[]) =>
	issues.map((i) => {
		const path = typeof i.path === 'string' ? i.path : i.path?.map(String).join('.')
		return (path ? `${path}: ` : '') + (i.message ?? '') + (i.hint ? ` (${i.hint})` : '')
	})

// Líneas de un error para la UI: la explicación de su código (si hay), el código y los issues de la API
export function errorLines(e: Error | null, explain: Record<string, string> = {}): string[] {
	if (!e) return []
	if (!(e instanceof HttpError)) return [e.message]
	const { error, message, issues } = e.body
	return [
		`${explain[error] ?? message ?? error} (${e.status} ${error})`,
		...(Array.isArray(issues) ? issueLines(issues) : []),
	]
}

// Contrato MetaDisplay, público y generado por la API desde los zod; la página tipa solo lo que lee
export const getContract = (file: 'asyncapi.json' | 'openapi.json') =>
	request<Record<string, unknown>>('GET', `/contract/${file}`)

// El de MetaDisplay 2 se publica como Markdown, no como JSON
export async function getContractV2() {
	const res = await fetch('/api/v1/contract/v2/mdp2.md')
	if (!res.ok) throw new HttpError(res.status, { error: `http_${res.status}` })
	return res.text()
}

// El id viene de la URL: se codifica para que no pueda salirse de /devices/…
const dev = (id: string) => `/devices/${encodeURIComponent(id)}`

// «?from=…&limit=…» sin los que faltan
const qs = (q: Record<string, string | number | undefined>) => {
	const s = new URLSearchParams(Object.entries(q).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])))
	return s.toString() ? `?${s}` : ''
}

export const me = () => request<User>('GET', '/auth/me')
export const login = (input: LoginInput) => request<unknown>('POST', '/auth/login', input)
export const register = (input: RegisterInput) => request<unknown>('POST', '/auth/register', input)
export const logout = () => request<unknown>('POST', '/auth/logout')
// «Mis datos»: la descarga es un enlace normal (la API responde con attachment); borrar pide la contraseña
export const EXPORT_URL = '/api/v1/auth/me/export'
export const deleteAccount = (password: string) => request<unknown>('DELETE', '/auth/me', { password })

export const listDevices = () => request<Device[]>('GET', '/devices')
export const createDevice = (input: CreateDeviceInput) => request<Device>('POST', '/devices', input)
export const getDevice = (id: string) => request<Device>('GET', dev(id))
export const patchDevice = (id: string, input: PatchDeviceInput) => request<Device>('PATCH', dev(id), input)
export const deleteDevice = (id: string) => request<unknown>('DELETE', dev(id))
export const toggleDevice = (id: string) => request<Device>('POST', `${dev(id)}/toggle`)
export const patchData = (id: string, data: PatchDataInput) => request<Device>('PATCH', `${dev(id)}/data`, data)
// La API admite hasta 200
export const listEvents = (id: string, limit = 50) => request<DeviceEvent[]>('GET', `${dev(id)}/events?limit=${limit}`)
// Devuelve el dispositivo sin esa clave en su data
export const deleteDeviceDataKey = (id: string, key: string) =>
	request<Device>('DELETE', `${dev(id)}/data/${encodeURIComponent(key)}`)
// Sin from ni to, las 24 h anteriores; limit hasta 1000 (100 por defecto)
export const getTelemetry = (id: string, q: { from?: string; to?: string; limit?: number } = {}) =>
	request<TelemetryReading[]>('GET', `${dev(id)}/telemetry${qs(q)}`)

export const listTokens = () => request<ApiToken[]>('GET', '/tokens')
export const createToken = (input: CreateTokenInput) => request<CreatedApiToken>('POST', '/tokens', input)
export const revokeToken = (id: string) => request<unknown>('DELETE', `/tokens/${encodeURIComponent(id)}`)

const oauthReq = (id: string) => `/oauth/requests/${encodeURIComponent(id)}`

export const getOAuthRequest = (id: string) => request<OAuthRequestInfo>('GET', oauthReq(id))
export const decideOAuthRequest = (id: string, approve: boolean, scopes?: Scope[]) =>
	request<OAuthDecision>('POST', oauthReq(id), { approve, scopes })
export const listOAuthGrants = () => request<OAuthGrant[]>('GET', '/oauth/grants')
export const revokeOAuthGrant = (id: string) => request<unknown>('DELETE', `/oauth/grants/${encodeURIComponent(id)}`)

const disp = (deviceId: string) => `/displays/${encodeURIComponent(deviceId)}`

// `protocol` solo viene en las de MetaDisplay 2
export const listDisplays = () => request<(Display & { protocol?: 2 })[]>('GET', '/displays')
export const createDisplay = (input: CreateDisplayInput) => request<Display>('POST', '/displays', input)
export const getDisplay = (deviceId: string) => request<DisplayDetail>('GET', disp(deviceId))
export const patchDisplay = (deviceId: string, input: PatchDisplayInput) =>
	request<Display>('PATCH', disp(deviceId), input)
export const deleteDisplay = (deviceId: string) => request<unknown>('DELETE', disp(deviceId))
// Guarda la escena y la deja activa
export const putActiveTemplate = (deviceId: string, t: DisplayTemplate) =>
	request<DisplayDetail>('PUT', `${disp(deviceId)}/template`, t)
export const listDisplayTemplates = (deviceId: string) =>
	request<DisplayTemplate[]>('GET', `${disp(deviceId)}/templates`)
// Guarda sin activar
export const putDisplayTemplate = (deviceId: string, t: DisplayTemplate) =>
	request<DisplayDetail>('PUT', `${disp(deviceId)}/templates/${encodeURIComponent(t.id)}`, t)
export const deleteDisplayTemplate = (deviceId: string, templateId: string) =>
	request<unknown>('DELETE', `${disp(deviceId)}/templates/${encodeURIComponent(templateId)}`)
export const putDisplayData = (deviceId: string, values: DisplayValues) =>
	request<{ values: DisplayValues }>('PUT', `${disp(deviceId)}/data`, values)
export const patchDisplayData = (deviceId: string, values: DisplayValues) =>
	request<{ values: DisplayValues }>('PATCH', `${disp(deviceId)}/data`, values)
export const listDisplayEvents = (deviceId: string) => request<DisplayEvent[]>('GET', `${disp(deviceId)}/events`)
export const sendDisplayCommand = (deviceId: string, command: DisplayCommand) =>
	request<{ ok: true }>('POST', `${disp(deviceId)}/commands`, command)

// ---------- Pantallas MetaDisplay 2 ----------
export type AssetMeta = {
	id: string
	hash: string
	w: number
	h: number
	n: number
	fmt: string
	bytes: number
	enabled?: boolean
}
export type DisplayDetailV2 = Display & {
	protocol: 2
	template: TemplateV2
	templates: { id: string; version: number; rev: string; enabled?: boolean }[]
	vars: Record<string, VarsValue>
	constants?: Constants // el servidor las mezcla en las variables que manda a la placa
	assets: AssetMeta[]
	// lo que anunció el último hello de la placa
	info:
		| (Pick<ValidateOptions, 'caps' | 'limits' | 'display'> & {
				fw?: string
				fps?: number
				// firmware 2.3: bytes libres al mandar el hello o el info
				mem?: { heap: number; block: number; fs: number; arena: number; state: number }
				problems?: { code: string; message: string }[]
		  })
		| null
}
export type DeviceState = { online: boolean; state: StateMessage | null; at: string | null }
export type Constants = Record<string, string | number | boolean>
export type DeviceEventV2 = { ts: string; name: string; data: Record<string, Scalar>; id: number; boot: number }

// activate: false solo la guarda (al subir varias, la pantalla no salta de una a otra)
export const putTemplateV2 = (deviceId: string, template: unknown, activate = true) =>
	request<DisplayDetailV2>('PUT', `${disp(deviceId)}/template${activate ? '' : '?activate=false'}`, template)
export const setTemplateEnabled = (deviceId: string, templateId: string, enabled: boolean) =>
	request<unknown>('PATCH', `${disp(deviceId)}/templates/${encodeURIComponent(templateId)}`, { enabled })
export const patchVars = (deviceId: string, vars: Record<string, unknown>) =>
	request<unknown>('PATCH', `${disp(deviceId)}/vars`, vars)
export const sendEvent = (deviceId: string, event: { name: string; v?: unknown }) =>
	request<unknown>('POST', `${disp(deviceId)}/events`, event)
export const getDisplayState = (deviceId: string) => request<DeviceState>('GET', `${disp(deviceId)}/state`)
export const getConstants = (deviceId: string) =>
	request<{ constants: Constants }>('GET', `${disp(deviceId)}/constants`)
export const putConstants = (deviceId: string, constants: Record<string, unknown>) =>
	request<{ constants: Constants }>('PUT', `${disp(deviceId)}/constants`, { constants })
export const getSavedTemplate = (deviceId: string, templateId: string) =>
	request<TemplateV2>('GET', `${disp(deviceId)}/templates/${encodeURIComponent(templateId)}`)
// Los `cmd` de MDP2 que no tienen equivalente 1.x
export type CmdV2 = { op: 'rotate'; rot: number } | { op: 'tz'; offset: number } | { op: 'reboot' } | { op: 'clear' }
export const sendCmd = (deviceId: string, cmd: CmdV2) => request<unknown>('POST', `${disp(deviceId)}/commands`, cmd)
export const listDeviceEventsV2 = (deviceId: string) => request<DeviceEventV2[]>('GET', `${disp(deviceId)}/events`)

// El secreto solo vuelve al crear el webhook
export type Hook = { event: string; url: string; secret?: string }
export const listHooks = (deviceId: string) => request<Hook[]>('GET', `${disp(deviceId)}/hooks`)
export const putHooks = (deviceId: string, hooks: Hook[]) => request<Hook[]>('PUT', `${disp(deviceId)}/hooks`, hooks)

const asset = (deviceId: string, id: string) => `${disp(deviceId)}/assets/${encodeURIComponent(id)}`
export const assetPreviewUrl = (deviceId: string, a: AssetMeta) =>
	`/api/v1${asset(deviceId, a.id)}/preview.png?h=${a.hash}`
export const uploadAsset = (deviceId: string, id: string, file: Blob, q: Record<string, string | undefined>) =>
	request<AssetMeta>('PUT', `${asset(deviceId, id)}${qs(q)}`, file)
export const deleteAsset = (deviceId: string, id: string) => request<unknown>('DELETE', asset(deviceId, id))
export const updateAsset = (deviceId: string, id: string, change: { enabled?: boolean; id?: string }) =>
	request<AssetMeta>('PATCH', asset(deviceId, id), change)

// La API no devuelve los píxeles: se rehacen desde la miniatura (la tira de fotogramas en vertical)
// shortcut: el canvas premultiplica el alfa, así que un píxel semitransparente puede variar de tono en la vista previa
export async function loadAsset(deviceId: string, a: AssetMeta): Promise<AssetInput> {
	const res = await fetch(assetPreviewUrl(deviceId, a), { credentials: 'same-origin' })
	if (!res.ok) throw new HttpError(res.status, { error: `http_${res.status}` })
	const img = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none' })
	const ctx = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext(
		'2d',
	)!
	ctx.drawImage(img, 0, 0)
	const { data } = ctx.getImageData(0, 0, img.width, img.height)
	return encodeAsset(new Uint8Array(data.buffer), a.w, a.h, a.n)
}

// Programas: los de un dispositivo (id) o una pantalla (id = hardwareId, md-…), y todos los míos
export type ScheduleTarget = Schedule['target']
const schedulesOf = (t: ScheduleTarget) => `${t.kind === 'device' ? dev(t.id) : disp(t.id)}/schedules`
const sched = (id: string) => `/schedules/${encodeURIComponent(id)}`

export const listSchedules = (t: ScheduleTarget) => request<Schedule[]>('GET', schedulesOf(t))
export const listAllSchedules = () => request<Schedule[]>('GET', '/schedules')
export const createSchedule = (t: ScheduleTarget, input: CreateScheduleInput) =>
	request<Schedule>('POST', schedulesOf(t), input)
export const patchSchedule = (id: string, patch: PatchScheduleInput) => request<Schedule>('PATCH', sched(id), patch)
export const deleteSchedule = (id: string) => request<unknown>('DELETE', sched(id))

// ---------- Biblioteca, galería y Plaza (docs/comunidad/) ----------
const lib = (id: string) => `/library/${encodeURIComponent(id)}`
export const listLibrary = () => request<LibraryItem[]>('GET', '/library')
export const getLibraryItem = (id: string) => request<LibraryDetail>('GET', lib(id))
// `deviceId`: de qué pantalla copiar las imágenes que use
export const addToLibrary = (input: { title?: string; template: unknown; deviceId?: string }) =>
	request<LibraryDetail>('POST', '/library', input)
export const patchLibraryItem = (id: string, input: { title?: string; template?: unknown }) =>
	request<LibraryDetail>('PATCH', lib(id), input)
export const deleteLibraryItem = (id: string) => request<unknown>('DELETE', lib(id))
export const applyLibraryItem = (id: string, deviceId: string) =>
	request<{ deviceId: string; templateId: string }>('POST', `${lib(id)}/apply`, { deviceId })

const pub = (id: string) => `/community/${encodeURIComponent(id)}`
export const listGallery = (q: {
	q?: string
	tag?: string
	sort?: string
	mine?: string
	liked?: string
	offset?: number
}) => request<Publication[]>('GET', `/community${qs(q)}`)
export const getPublication = (id: string) => request<PublicationDetail>('GET', pub(id))
export const publish = (input: PublishInput) => request<PublicationDetail>('POST', '/community', input)
export const hidePublication = (id: string, hidden: boolean) => request<unknown>('PATCH', pub(id), { hidden })
export const deletePublication = (id: string) => request<unknown>('DELETE', pub(id))
export const installPublication = (id: string) => request<LibraryDetail>('POST', `${pub(id)}/install`)
export const likePublication = (id: string, on: boolean) => request<unknown>(on ? 'PUT' : 'DELETE', `${pub(id)}/like`)
export const addComment = (id: string, body: string) => request<unknown>('POST', `${pub(id)}/comments`, { body })
export const deleteComment = (id: string, commentId: string) =>
	request<unknown>('DELETE', `${pub(id)}/comments/${encodeURIComponent(commentId)}`)
export const reportPublication = (id: string, reason: string) =>
	request<unknown>('POST', `${pub(id)}/report`, { reason })

export type Skill = { name: string; title: string; description: string }
export const listSkills = () => request<Skill[]>('GET', '/skills')
// Las guías son Markdown servido como texto
export async function getSkillText(name: string) {
	const res = await fetch(`/api/v1/skills/${encodeURIComponent(name)}`, { credentials: 'same-origin' })
	if (!res.ok) throw new HttpError(res.status, { error: res.status === 404 ? 'not_found' : `http_${res.status}` })
	return res.text()
}

export const getPlaza = () => request<Plaza>('GET', '/plaza')
export const getReview = () => request<Review>('GET', '/plaza/review')
export const reviewPublication = (id: string, status: 'published' | 'hidden') =>
	request<unknown>('POST', `/plaza/review/${encodeURIComponent(id)}`, { status })
export const resolveReport = (id: string) =>
	request<unknown>('POST', `/plaza/reports/${encodeURIComponent(id)}/resolve`)
export const createChallenge = (input: { title: string; description: string; tag: string; endsAt: string }) =>
	request<unknown>('POST', '/plaza/challenges', input)
export const deleteChallenge = (id: string) => request<unknown>('DELETE', `/plaza/challenges/${id}`)
export const createCollection = (input: { title: string; description: string; publicationIds: string[] }) =>
	request<unknown>('POST', '/plaza/collections', input)
export const deleteCollection = (id: string) => request<unknown>('DELETE', `/plaza/collections/${id}`)
export const follow = (authorId: string, on: boolean) =>
	request<unknown>(on ? 'PUT' : 'DELETE', `/plaza/follow/${authorId}`)

// ---------- Pantallas compartidas ----------
const members = (deviceId: string) => `${disp(deviceId)}/members`
const shared = (id: string) => `/shared/${encodeURIComponent(id)}`
const room = (id: string) => `/rooms/${encodeURIComponent(id)}`

export const getMembers = (deviceId: string) => request<Members>('GET', members(deviceId))
export const inviteMember = (deviceId: string, input: { username: string; permissions: Permission[]; link: boolean }) =>
	request<void>('POST', members(deviceId), input)
export const setMemberPermissions = (deviceId: string, userId: string, permissions: Permission[]) =>
	request<void>('PATCH', `${members(deviceId)}/${userId}`, { permissions })
export const removeMember = (deviceId: string, userId: string) =>
	request<void>('DELETE', `${members(deviceId)}/${userId}`)
export const pauseSharing = (deviceId: string, paused: boolean) =>
	request<void>('PATCH', `${disp(deviceId)}/sharing`, { paused })

export const listShared = () => request<SharedList>('GET', '/shared')
export const getShared = (id: string) => request<SharedView>('GET', shared(id))
export const getSharedAssets = (id: string) => request<SharedAssets>('GET', `${shared(id)}/assets`)
export const acceptShared = (id: string, link?: { deviceId: string; permissions: Permission[] }) =>
	request<void>('POST', `${shared(id)}/accept`, { link })
export const leaveShared = (id: string) => request<void>('DELETE', shared(id))
export const sharedEvent = (id: string, name: string) => request<void>('POST', `${shared(id)}/events`, { name })
export const sharedVars = (id: string, vars: Record<string, Scalar>) =>
	request<void>('PATCH', `${shared(id)}/vars`, vars)
export const sharedTemplate = (id: string, body: { templateId: string } | { libraryId: string }) =>
	request<void>('PUT', `${shared(id)}/template`, body)

// ---------- Enlaces entre pantallas ----------
export const listLinks = () => request<Link[]>('GET', '/links')
export const createLink = (input: LinkInput) => request<Link>('POST', '/links', input)
export const patchLink = (id: string, input: LinkPatchInput) =>
	request<Link>('PATCH', `/links/${encodeURIComponent(id)}`, input)
export const deleteLink = (id: string) => request<void>('DELETE', `/links/${encodeURIComponent(id)}`)
export const putLinkScene = (display: string, kind: LinkKind) =>
	request<{ templateId: string }>('PUT', '/links/scene', { display, kind })

// Token por pantalla para Automatizar: solo datos y eventos de esa pantalla. Se ve una vez.
export const createScreenToken = (displayId: string, name: string) =>
	createToken({ name, scopes: ['display:vars', 'display:events'], displayIds: [displayId] })

export const blockUser = (username: string) => request<void>('POST', '/blocks', { username })
export const unblockUser = (userId: string) => request<void>('DELETE', `/blocks/${userId}`)

export const listRooms = () => request<Room[]>('GET', '/rooms')
export const createRoom = (name: string) => request<{ id: string }>('POST', '/rooms', { name })
export const getRoom = (id: string) => request<RoomDetail>('GET', room(id))
export const inviteToRoom = (id: string, username: string) => request<void>('POST', `${room(id)}/members`, { username })
export const joinRoom = (id: string, deviceId?: string) => request<void>('PUT', `${room(id)}/me`, { deviceId })
export const leaveRoom = (id: string) => request<void>('DELETE', `${room(id)}/me`)
export const removeFromRoom = (id: string, userId: string) => request<void>('DELETE', `${room(id)}/members/${userId}`)
export const postRoom = (id: string, text: string) => request<void>('POST', `${room(id)}/messages`, { text })

// ---------- Vincular una pantalla con el QR (SPEC-2.4 §3.2) ----------
const claim = (code: string) => `/claims/${encodeURIComponent(code)}`
export const getClaim = (code: string) => request<ClaimInfo>('GET', claim(code))
export const postClaim = (code: string, name?: string) =>
	request<{ display: DisplaySummary }>('POST', claim(code), name ? { name } : {})

// Últimas alertas de una pantalla (SPEC §5.4), la más reciente primero
export const listAlerts = (deviceId: string, limit = 1) =>
	request<Record<string, unknown>[]>('GET', `${disp(deviceId)}/events?kind=alert&limit=${limit}`)
