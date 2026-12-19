// Biblioteca de plantillas, galería pública y Plaza (docs/comunidad/)
import { z } from 'zod'
import type { AssetInput, TemplateV2 } from './v2'

const Title = z.string().trim().min(1).max(60)
const Text = z.string().trim().max(2000)
export const Tag = z
	.string()
	.trim()
	.toLowerCase()
	.regex(/^[a-záéíóúñ0-9][a-záéíóúñ0-9-]{0,23}$/)
export const GithubUrl = z.url({ protocol: /^https$/, hostname: /^github\.com$/ }).max(200)

export const LibraryCreateInput = z.object({
	title: Title.optional(),
	template: z.unknown(), // se valida con validateTemplate
	deviceId: z.string().optional(), // de qué pantalla copiar las imágenes que usa
})
export const LibraryPatchInput = z.object({ title: Title.optional(), template: z.unknown().optional() })
export const LibraryApplyInput = z.object({ deviceId: z.string(), activate: z.boolean().default(true) })

export const PublishInput = z.object({
	libraryId: z.uuid(),
	title: Title,
	description: Text.default(''),
	howto: Text.default(''),
	tags: z.array(Tag).max(5).default([]),
	githubUrl: GithubUrl.nullish(),
	skill: z.string().max(60).nullish(),
})
export type PublishInput = z.input<typeof PublishInput>

export const GalleryQuery = z.object({
	q: z.string().max(80).default(''),
	tag: z.string().max(24).default(''),
	sort: z.enum(['recientes', 'likes', 'descargas', 'uso']).default('recientes'),
	author: z.string().max(40).default(''),
	mine: z.enum(['true', 'false']).default('false'),
	/** Solo las que me gustan (mis favoritas). Sin sesión no filtra nada. */
	liked: z.enum(['true', 'false']).default('false'),
	offset: z.coerce.number().int().min(0).max(10_000).default(0),
})
export const CommentInput = z.object({ body: z.string().trim().min(1).max(500) })
export const ReportInput = z.object({ reason: z.string().trim().min(3).max(300) })
export const ReviewInput = z.object({ status: z.enum(['published', 'hidden']) })
export const ChallengeInput = z.object({
	title: Title,
	description: Text.default(''),
	tag: Tag,
	endsAt: z.iso.datetime(),
})
export const CollectionInput = z.object({
	title: Title,
	description: Text.default(''),
	publicationIds: z.array(z.uuid()).min(1).max(24),
})

export type LibraryAsset = AssetInput & { bytes: number }
export type LibraryItem = {
	id: string
	title: string
	template: TemplateV2
	/** La publicación de la que se instaló o que el propio usuario publicó desde ella. */
	publicationId: string | null
	updatedAt: string
}
export type LibraryDetail = LibraryItem & { assets: Record<string, LibraryAsset> }

export type Publication = {
	id: string
	title: string
	description: string
	tags: string[]
	author: string
	authorId: string
	template: TemplateV2
	hasAssets: boolean
	version: number
	status: 'pending' | 'published' | 'hidden'
	hidden: boolean
	/** Publicada por un administrador: las plantillas oficiales de Atekos. */
	official: boolean
	likes: number
	downloads: number
	inUse: number
	liked: boolean
	mine: boolean
	updatedAt: string
}
export type PublicationComment = { id: string; author: string; body: string; createdAt: string; canDelete: boolean }
export type PublicationDetail = Publication & {
	howto: string
	githubUrl: string | null
	skill: string | null
	assets: Record<string, LibraryAsset>
	remixOf: { id: string; title: string; author: string } | null
	comments: PublicationComment[]
}

export type Plaza = {
	activity: {
		kind: 'publicacion' | 'remezcla' | 'comentario'
		author: string
		publicationId: string
		title: string
		at: string
	}[]
	challenges: { id: string; title: string; description: string; tag: string; endsAt: string; entries: number }[]
	creators: { id: string; username: string; templates: number; likes: number; downloads: number; followed: boolean }[]
	collections: { id: string; title: string; description: string; items: { id: string; title: string }[] }[]
}
export type Review = {
	pending: Publication[]
	reports: { id: string; publicationId: string; title: string; author: string; reason: string }[]
}
