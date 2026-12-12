import { readFileSync } from 'node:fs'
import { metaDisplayAsyncApi, metaDisplayOpenApi } from '@atekos/shared/contract'
import { ClientMessage, ServerMessage, TemplateSchema } from '@atekos/shared/v2'
import { z } from 'zod'

// Contrato MetaDisplay (docs/metadisplay/README.md) tal como lo publica este despliegue: la REST y el MCP.
const build = { 'asyncapi.json': metaDisplayAsyncApi, 'openapi.json': metaDisplayOpenApi }
export type ContractFile = keyof typeof build
export const CONTRACT_FILES = Object.keys(build) as ContractFile[]

const cache = new Map<string, string>()
// Se genera una vez por origen: los esquemas no cambian mientras el proceso vive. maxBytes = DISPLAY_MAX_TEMPLATE_BYTES.
export function contractJson(file: ContractFile, origin: string, maxBytes: number) {
	const key = `${file} ${origin} ${maxBytes}`
	let json = cache.get(key)
	if (!json) {
		if (cache.size >= 8) cache.clear() // sin PUBLIC_URL el origen sale del Host del cliente: que no crezca sin límite
		cache.set(key, (json = JSON.stringify(build[file](origin, maxBytes))))
	}
	return json
}

// ---------- MetaDisplay 2 (docs/metadisplay2/README.md). Lo de arriba es el 1.x, histórico. ----------

// Las hojas de los esquemas son `z.custom`: se describen con el mensaje y la pista que daría el validador.
const toSchema = (title: string, schema: z.ZodType) =>
	z.toJSONSchema(schema, {
		io: 'input',
		unrepresentable: 'any',
		override: ({ zodSchema, jsonSchema }) => {
			if (zodSchema._zod.def.type !== 'custom') return
			const issue = z.safeParse(zodSchema, Symbol()).error?.issues[0]
			if (issue?.code !== 'custom') return
			const { code, hint = '' } = issue.params ?? {}
			// en un id el mensaje cita el valor recibido; basta la pista con el patrón
			jsonSchema.description = code === 'bad_id' || !hint ? hint || issue.message : `${issue.message}. ${hint}`
		},
		metadata: z.registry<{ title?: string }>().add(schema, { title }),
	})

export const jsonSchemasV2 = () => ({
	'template.schema.json': toSchema('MetaDisplay 2 · plantilla', TemplateSchema),
	'messages.schema.json': toSchema('MetaDisplay 2 · mensajes WSS', z.union([ClientMessage, ServerMessage])),
})

// En la imagen, tsup copia docs/metadisplay2 junto a main.js (publicDir).
const docsV2 = new URL(import.meta.url.endsWith('.ts') ? '../../../docs/metadisplay2/' : './', import.meta.url)
const DOCS_V2: Record<string, string> = { 'mdp2.md': 'CONTRATO.md', 'fonts/FORMAT.md': 'fonts/FORMAT.md' }
export const CONTRACT_V2_FILES = [...Object.keys(DOCS_V2), 'template.schema.json', 'messages.schema.json']

const cacheV2 = new Map<string, string>()
// null si el fichero no es del contrato 2.
export function contractV2(file: string) {
	if (!CONTRACT_V2_FILES.includes(file)) return null
	let text = cacheV2.get(file)
	if (!text) {
		const doc = DOCS_V2[file]
		const schemas: Record<string, unknown> = doc ? {} : jsonSchemasV2()
		text = doc ? readFileSync(new URL(doc, docsV2), 'utf8') : JSON.stringify(schemas[file])
		cacheV2.set(file, text)
	}
	return { text, mimeType: file.endsWith('.md') ? 'text/markdown' : 'application/json' }
}
