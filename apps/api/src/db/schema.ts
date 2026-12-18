import {
	pgTable,
	pgEnum,
	uuid,
	text,
	boolean,
	integer,
	jsonb,
	timestamp,
	smallint,
	customType,
	uniqueIndex,
	primaryKey,
	index,
	check,
	type AnyPgColumn,
} from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import type { OAuthClientInformationFull } from '@modelcontextprotocol/sdk/shared/auth.js'
import type { DisplayInfo, DisplayTemplate, ScheduleAction, ScheduleResult, ScheduleWhen } from '@atekos/shared'
import type { ActionBody, TemplateV2, Vars } from '@atekos/shared/v2'
import type { LibraryAsset, LinkKind, Permission } from '@atekos/shared'
import type { Constants, Mdp2Info } from '../modules/displays/domain/ports'

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' })

export const visibility = pgEnum('visibility', ['public', 'private'])
export const deviceType = pgEnum('device_type', ['light', 'switch', 'sensor', 'generic'])
export const deviceStatus = pgEnum('device_status', ['active', 'inactive'])

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()

export const users = pgTable('users', {
	id: uuid('id').primaryKey().defaultRandom(),
	email: text('email').notNull().unique(), // se guarda en minúsculas
	username: text('username').notNull().unique(),
	passwordHash: text('password_hash').notNull(), // argon2id
	createdAt: createdAt(),
})

export const devices = pgTable(
	'devices',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		ownerId: uuid('owner_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		slug: text('slug').notNull(), // "cuarto", único por dueño
		name: text('name').notNull(),
		description: text('description').notNull().default(''),
		type: deviceType('type').notNull().default('generic'),
		state: boolean('state').notNull().default(false),
		data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
		visibility: visibility('visibility').notNull().default('private'),
		status: deviceStatus('status').notNull().default('active'),
		createdAt: createdAt(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [uniqueIndex('devices_owner_slug').on(t.ownerId, t.slug)],
)

// MetaDisplay (docs/metadisplay/DISENO.md §2)
export const displays = pgTable('displays', {
	id: uuid('id').primaryKey().defaultRandom(),
	ownerId: uuid('owner_id')
		.notNull()
		.references(() => users.id, { onDelete: 'cascade' }),
	hardwareId: text('hardware_id').notNull().unique(), // 'md-34B7DA01ABCD', normalizado por DisplayHardwareId
	name: text('name').notNull(),
	protocol: smallint('protocol').$type<1 | 2>().notNull().default(1), // contrato MetaDisplay que habla la placa
	activeTemplateId: text('active_template_id').notNull(),
	values: jsonb('values').$type<Vars>().notNull().default({}), // solo MDP2 guarda arreglos (listas)
	constants: jsonb('constants').$type<Constants>().notNull().default({}), // MDP2: propias de la pantalla (§18.8)
	info: jsonb('info').$type<DisplayInfo | Mdp2Info>(), // la última ficha de la placa (hello o device.info)
	lastSeenAt: timestamp('last_seen_at', { withTimezone: true }), // último contacto de la placa
	sharingPaused: boolean('sharing_paused').notNull().default(false), // los invitados no entran
	secretHash: text('secret_hash'), // 2.4 (§1): sha256 del secreto de la placa; null = vinculada con token, sin enrolment
	createdAt: createdAt(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const displayTemplates = pgTable(
	'display_templates',
	{
		displayId: uuid('display_id')
			.notNull()
			.references(() => displays.id, { onDelete: 'cascade' }),
		templateId: text('template_id').notNull(),
		version: integer('version').notNull(), // v1: la manda el cliente; v2: autoincremento del servidor
		rev: text('rev'), // solo v2: SHA-256 recortado del JSON canónico
		body: jsonb('body').$type<DisplayTemplate | TemplateV2>().notNull(),
		enabled: boolean('enabled').notNull().default(true), // desactivada: se guarda, pero no se puede enviar
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
		// MDP2: de qué plantilla de la biblioteca salió; se pierde al editarla en la pantalla
		libraryId: uuid('library_id').references((): AnyPgColumn => libraryTemplates.id, { onDelete: 'set null' }),
	},
	(t) => [primaryKey({ columns: [t.displayId, t.templateId] })],
)

// MDP2: assets de una pantalla. Siempre por (pantalla, id), nunca direccionados globalmente por hash.
export const displayAssets = pgTable(
	'display_assets',
	{
		displayId: uuid('display_id')
			.notNull()
			.references(() => displays.id, { onDelete: 'cascade' }),
		assetId: text('asset_id').notNull(),
		hash: text('hash').notNull(),
		fmt: text('fmt').$type<'idx' | 'rgb'>().notNull(),
		z: text('z').$type<'rle' | 'none'>().notNull(),
		w: integer('w').notNull(),
		h: integer('h').notNull(),
		n: integer('n').notNull(),
		key: text('key'),
		bytes: integer('bytes').notNull(),
		data: bytea('data').notNull(),
		enabled: boolean('enabled').notNull().default(true), // desactivada: no va a la placa ni ocupa su cuota
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.displayId, t.assetId] })],
)

// 2.4 (§5.3): acciones HTTP de una pantalla; sustituyen a display_webhooks. Los secretos van cifrados.
export const displayActions = pgTable(
	'display_actions',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		displayId: uuid('display_id')
			.notNull()
			.references(() => displays.id, { onDelete: 'cascade' }),
		position: integer('position').notNull().default(0),
		on: text('on').notNull(), // evento de la plantilla, alert:<code> o alert:*
		name: text('name').notNull(),
		enabled: boolean('enabled').notNull().default(true),
		method: text('method').notNull().default('POST'),
		url: text('url').notNull(),
		query: jsonb('query').$type<Record<string, string>>(),
		headers: jsonb('headers').$type<Record<string, string>>(),
		body: jsonb('body').$type<ActionBody>(), // null = el JSON {display,name,data,id,ts} de los webhooks
		authType: text('auth_type').$type<'none' | 'bearer' | 'header'>().notNull().default('none'),
		authName: text('auth_name'),
		authSecretEnc: text('auth_secret_enc'),
		sign: boolean('sign').notNull().default(false),
		signSecretEnc: text('sign_secret_enc'),
		applyResponseVars: boolean('apply_response_vars').notNull().default(false),
		createdAt: createdAt(),
	},
	(t) => [index('display_actions_display').on(t.displayId, t.position)],
)

// 2.4 (§3): una placa pide vincularse (`POST /enroll`); el código y el pollToken se guardan hasheados.
export const deviceEnrollments = pgTable(
	'device_enrollments',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		deviceId: text('device_id').notNull(), // hardwareId normalizado
		secretHash: text('secret_hash').notNull(),
		codeHash: text('code_hash').notNull().unique(),
		pollHash: text('poll_hash').notNull().unique(),
		fw: text('fw').notNull().default(''),
		takeover: boolean('takeover').notNull().default(false),
		expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
		claimedAt: timestamp('claimed_at', { withTimezone: true }),
		displayId: uuid('display_id').references(() => displays.id, { onDelete: 'set null' }),
		name: text('name'), // el de la pantalla vinculada, para el `poll`
		tokenEnc: text('token_enc'), // el token cifrado, solo hasta que el `poll` lo entrega
		tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
		createdAt: createdAt(),
	},
	(t) => [index('device_enrollments_device').on(t.deviceId), index('device_enrollments_expires').on(t.expiresAt)],
)

// 2.4 (§9): instrucciones largas de una plantilla (para personas e IA); nunca van a la placa.
export const displayTemplateDocs = pgTable(
	'display_template_docs',
	{
		displayId: uuid('display_id')
			.notNull()
			.references(() => displays.id, { onDelete: 'cascade' }),
		templateId: text('template_id').notNull(),
		instructions: text('instructions').notNull(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.displayId, t.templateId] })],
)

export const apiTokens = pgTable('api_tokens', {
	id: uuid('id').primaryKey().defaultRandom(),
	userId: uuid('user_id')
		.notNull()
		.references(() => users.id, { onDelete: 'cascade' }),
	deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'cascade' }), // null = todos mis dispositivos
	displayId: uuid('display_id').references(() => displays.id, { onDelete: 'cascade' }), // token ligado a una pantalla
	// token por pantalla (display:vars, display:events): sus pantallas, propias o compartidas. Sin FK: cada petición
	// comprueba que la pantalla exista y que siga habiendo permiso.
	displayIds: uuid('display_ids').array(),
	name: text('name').notNull(), // "ESP cuarto"
	prefix: text('prefix').notNull(), // "dmt_AbC12": para reconocerlo en la UI
	tokenHash: text('token_hash').notNull().unique(), // HMAC-SHA256; el token en claro nunca se guarda
	scopes: text('scopes').array().notNull(),
	expiresAt: timestamp('expires_at', { withTimezone: true }),
	lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
	revokedAt: timestamp('revoked_at', { withTimezone: true }),
	createdAt: createdAt(),
})

// OAuth del servidor MCP (docs/MCP.md). Los clientes se registran solos (DCR, RFC 7591).
export const oauthClients = pgTable('oauth_clients', {
	id: text('id').primaryKey(), // client_id (uuid que genera el SDK)
	// Metadatos tal cual los devuelve el registro. client_secret va en claro porque el SDK lo compara así;
	// sin el código de un consentimiento y su verificador PKCE no sirve para sacar tokens.
	info: jsonb('info').$type<OAuthClientInformationFull>().notNull(),
	createdAt: createdAt(),
})

// Un grant = una app conectada: el access y el refresh vigentes de un usuario en un cliente.
export const oauthGrants = pgTable('oauth_grants', {
	id: uuid('id').primaryKey().defaultRandom(),
	userId: uuid('user_id')
		.notNull()
		.references(() => users.id, { onDelete: 'cascade' }),
	clientId: text('client_id')
		.notNull()
		.references(() => oauthClients.id, { onDelete: 'cascade' }),
	scopes: text('scopes').array().notNull(),
	accessHash: text('access_hash').notNull().unique(), // HMAC, como api_tokens
	accessExpiresAt: timestamp('access_expires_at', { withTimezone: true }).notNull(),
	refreshHash: text('refresh_hash').notNull().unique(),
	refreshExpiresAt: timestamp('refresh_expires_at', { withTimezone: true }).notNull(),
	lastUsedAt: timestamp('last_used_at', { withTimezone: true }), // se actualiza al refrescar
	revokedAt: timestamp('revoked_at', { withTimezone: true }),
	createdAt: createdAt(),
})

// Programas: acción recurrente (o de una vez) sobre un dispositivo o una pantalla. next_run_at null = no volverá a correr.
export const schedules = pgTable(
	'schedules',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		ownerId: uuid('owner_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'cascade' }),
		displayId: uuid('display_id').references(() => displays.id, { onDelete: 'cascade' }),
		name: text('name').notNull().default(''),
		when: jsonb('when').$type<ScheduleWhen>().notNull(),
		action: jsonb('action').$type<ScheduleAction>().notNull(),
		enabled: boolean('enabled').notNull().default(true),
		nextRunAt: timestamp('next_run_at', { withTimezone: true }),
		lastRunAt: timestamp('last_run_at', { withTimezone: true }),
		lastResult: text('last_result').$type<ScheduleResult>(),
		createdAt: createdAt(),
	},
	(t) => [
		check('schedules_one_target', sql`num_nonnulls(${t.deviceId}, ${t.displayId}) = 1`),
		index('schedules_due')
			.on(t.nextRunAt)
			.where(sql`${t.enabled}`),
		index('schedules_device').on(t.deviceId),
		index('schedules_display').on(t.displayId),
	],
)

// Biblioteca y galería (docs/comunidad/). Una plantilla es del usuario, con su copia de las imágenes: no necesita pantalla.
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
const userRef = (name: string) =>
	uuid(name)
		.notNull()
		.references(() => users.id, { onDelete: 'cascade' })
const publicationRef = () =>
	uuid('publication_id')
		.notNull()
		.references(() => publications.id, { onDelete: 'cascade' })

export const publicationStatus = pgEnum('publication_status', ['pending', 'published', 'hidden'])

export const publications = pgTable(
	'publications',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		ownerId: userRef('owner_id'),
		title: text('title').notNull(),
		description: text('description').notNull().default(''),
		howto: text('howto').notNull().default(''),
		tags: text('tags').array().notNull().default([]),
		githubUrl: text('github_url'),
		skill: text('skill'),
		template: jsonb('template').$type<TemplateV2>().notNull(),
		assets: jsonb('assets').$type<Record<string, LibraryAsset>>().notNull().default({}),
		version: integer('version').notNull().default(1),
		status: publicationStatus('status').notNull().default('pending'), // lo decide la moderación
		hidden: boolean('hidden').notNull().default(false), // lo decide el autor
		remixOf: uuid('remix_of').references((): AnyPgColumn => publications.id, { onDelete: 'set null' }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(t) => [index('publications_owner').on(t.ownerId)],
)

export const libraryTemplates = pgTable(
	'library_templates',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		ownerId: userRef('owner_id'),
		title: text('title').notNull(),
		body: jsonb('body').$type<TemplateV2>().notNull(),
		assets: jsonb('assets').$type<Record<string, LibraryAsset>>().notNull().default({}),
		bytes: integer('bytes').notNull(),
		publicationId: uuid('publication_id').references(() => publications.id, { onDelete: 'set null' }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(t) => [index('library_templates_owner').on(t.ownerId), index('library_templates_publication').on(t.publicationId)],
)

export const publicationLikes = pgTable(
	'publication_likes',
	{ publicationId: publicationRef(), userId: userRef('user_id') },
	(t) => [primaryKey({ columns: [t.publicationId, t.userId] })],
)

export const publicationInstalls = pgTable(
	'publication_installs',
	{ publicationId: publicationRef(), userId: userRef('user_id'), createdAt: createdAt() },
	(t) => [primaryKey({ columns: [t.publicationId, t.userId] })],
)

export const publicationComments = pgTable(
	'publication_comments',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		publicationId: publicationRef(),
		userId: userRef('user_id'),
		body: text('body').notNull(),
		createdAt: createdAt(),
	},
	(t) => [index('publication_comments_publication').on(t.publicationId)],
)

export const publicationReports = pgTable(
	'publication_reports',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		publicationId: publicationRef(),
		userId: userRef('user_id'),
		reason: text('reason').notNull(),
		resolved: boolean('resolved').notNull().default(false),
		createdAt: createdAt(),
	},
	(t) => [uniqueIndex('publication_reports_once').on(t.publicationId, t.userId)],
)

// Plaza (solo administradores, docs/comunidad/PLAZA.md)
export const follows = pgTable('follows', { userId: userRef('user_id'), authorId: userRef('author_id') }, (t) => [
	primaryKey({ columns: [t.userId, t.authorId] }),
])

export const challenges = pgTable('challenges', {
	id: uuid('id').primaryKey().defaultRandom(),
	title: text('title').notNull(),
	description: text('description').notNull().default(''),
	tag: text('tag').notNull(),
	endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
	createdAt: createdAt(),
})

export const collections = pgTable('collections', {
	id: uuid('id').primaryKey().defaultRandom(),
	title: text('title').notNull(),
	description: text('description').notNull().default(''),
	publicationIds: uuid('publication_ids').array().notNull(),
	createdAt: createdAt(),
})

// Pantallas compartidas (docs/compartir-pantallas/). El dueño no está en display_members: es displays.owner_id.
export const memberStatus = pgEnum('member_status', ['invited', 'active'])
const displayRef = () =>
	uuid('display_id')
		.notNull()
		.references(() => displays.id, { onDelete: 'cascade' })

export const displayMembers = pgTable(
	'display_members',
	{
		displayId: displayRef(),
		userId: userRef('user_id'),
		status: memberStatus('status').notNull().default('invited'),
		permissions: text('permissions').array().$type<Permission[]>().notNull().default([]),
		link: boolean('link').notNull().default(false), // pide corresponder con una pantalla del invitado
		createdAt: createdAt(),
	},
	(t) => [primaryKey({ columns: [t.displayId, t.userId] }), index('display_members_user').on(t.userId)],
)

export const userBlocks = pgTable(
	'user_blocks',
	{ userId: userRef('user_id'), blockedId: userRef('blocked_id') },
	(t) => [primaryKey({ columns: [t.userId, t.blockedId] })],
)

export const displayActivity = pgTable(
	'display_activity',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		displayId: displayRef(),
		userId: userRef('user_id'),
		action: text('action').notNull(),
		detail: text('detail').notNull().default(''),
		createdAt: createdAt(),
	},
	(t) => [index('display_activity_display').on(t.displayId, t.createdAt)],
)

export const rooms = pgTable('rooms', {
	id: uuid('id').primaryKey().defaultRandom(),
	ownerId: userRef('owner_id'),
	name: text('name').notNull(),
	createdAt: createdAt(),
})

const roomRef = () =>
	uuid('room_id')
		.notNull()
		.references(() => rooms.id, { onDelete: 'cascade' })

export const roomMembers = pgTable(
	'room_members',
	{
		roomId: roomRef(),
		userId: userRef('user_id'),
		displayId: uuid('display_id').references(() => displays.id, { onDelete: 'set null' }),
		status: memberStatus('status').notNull().default('invited'),
	},
	(t) => [primaryKey({ columns: [t.roomId, t.userId] })],
)

export const roomMessages = pgTable(
	'room_messages',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		roomId: roomRef(),
		userId: userRef('user_id'),
		body: text('body').notNull(),
		createdAt: createdAt(),
	},
	(t) => [index('room_messages_room').on(t.roomId, t.createdAt)],
)

// Enlaces entre pantallas (docs/compartir-pantallas/ENLACES.md): lo que una manda, el servidor lo reenvía a las demás.
export const displayLinks = pgTable('display_links', {
	id: uuid('id').primaryKey().defaultRandom(),
	ownerId: userRef('owner_id'), // quien lo creó; sus pantallas reciben de todas las del enlace
	name: text('name').notNull(),
	kind: text('kind').$type<LinkKind>().notNull(),
	paused: boolean('paused').notNull().default(false),
	createdAt: createdAt(),
})

export const displayLinkMembers = pgTable(
	'display_link_members',
	{
		linkId: uuid('link_id')
			.notNull()
			.references(() => displayLinks.id, { onDelete: 'cascade' }),
		displayId: displayRef(),
	},
	(t) => [primaryKey({ columns: [t.linkId, t.displayId] }), index('display_link_members_display').on(t.displayId)],
)
