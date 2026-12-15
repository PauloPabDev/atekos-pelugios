import { stripUi, templateRev, type TemplateV2 } from '@atekos/shared/v2'
import { z } from 'zod'
import { NotFound } from '../../../../shared/errors'
import type { Actor } from '../../../devices/domain/policy'
import type { DisplayAssetRepository } from '../../domain/ports'
import { findV2, type DisplayDeps } from '../access'
import { invalid, issue } from './issues'
import { assertTemplate, MAX_TEMPLATES_PER_DISPLAY } from './template'

export const MAX_EDIT_OPS = 200

export const EditOp = z.strictObject({
	op: z.enum(['add', 'replace', 'remove', 'move']),
	path: z.string(),
	value: z.unknown().optional(),
	from: z.string().optional(),
})
export type EditOp = z.infer<typeof EditOp>

// Contenedores opcionales de la plantilla: `add` los crea si faltan.
const CONTAINERS: Record<string, () => object> = {
	screen: () => ({}),
	vars: () => ({}),
	lists: () => ({}),
	defs: () => ({}),
	functions: () => ({}),
	timelines: () => ({}),
	ui: () => ({}),
	rules: () => [],
	persist: () => [],
}

type Node = Record<string, unknown> | unknown[]

class BadOp extends Error {}

// Dónde cae una ruta: el contenedor y la clave o el índice. En un arreglo, además de número o «-», vale el `id`
// de una capa o de un elemento.
function locate(root: Node, path: string, adding: boolean) {
	if (!path.startsWith('/')) throw new BadOp(`La ruta «${path}» debe empezar por /`)
	const parts = path
		.slice(1)
		.split('/')
		.map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'))
	if (parts.includes('__proto__')) throw new BadOp('«__proto__» no se admite')
	let parent: Node = root
	for (let n = 0; ; n++) {
		const part = parts[n]!
		const last = n === parts.length - 1
		let key: string | number = part
		if (Array.isArray(parent)) {
			if (part === '-') key = parent.length
			else if (/^\d+$/.test(part)) key = Number(part)
			else key = parent.findIndex((x) => (x as { id?: unknown } | null)?.id === part)
			const max = last && adding ? parent.length : parent.length - 1
			if (key < 0 || key > max) throw new BadOp(`No existe «${part}» en «${path}»`)
		} else if (!Object.hasOwn(parent, part) && !(last && adding)) {
			if (!adding || parent !== root || !Object.hasOwn(CONTAINERS, part))
				throw new BadOp(`No existe «${part}» en «${path}»`)
			parent[part] = CONTAINERS[part]!()
		}
		if (last) return { parent, key }
		const next: unknown = (parent as Record<string | number, unknown>)[key]
		if (typeof next !== 'object' || next === null) throw new BadOp(`«${part}» no contiene nada en «${path}»`)
		parent = next as Node
	}
}

function take(root: Node, path: string): unknown {
	const { parent, key } = locate(root, path, false)
	if (Array.isArray(parent)) return parent.splice(key as number, 1)[0]
	const value = parent[key]
	delete parent[key]
	return value
}

function put(root: Node, path: string, value: unknown) {
	const { parent, key } = locate(root, path, true)
	if (Array.isArray(parent)) parent.splice(key as number, 0, value)
	else parent[key] = value
}

/** Aplica las operaciones (JSON Patch, con ids además de índices) sobre una copia. */
export function applyOps(template: object, ops: readonly EditOp[]) {
	const next = structuredClone(template) as Record<string, unknown>
	ops.forEach(({ op, path, value, from }, n) => {
		try {
			if ((op === 'add' || op === 'replace') && value === undefined) throw new BadOp(`«${op}» necesita value`)
			if (op === 'add') put(next, path, value)
			else if (op === 'remove') take(next, path)
			else if (op === 'replace') {
				const { parent, key } = locate(next, path, false)
				;(parent as Record<string | number, unknown>)[key] = value
			} else {
				if (from === undefined) throw new BadOp('«move» necesita from')
				put(next, path, take(next, from))
			}
		} catch (err) {
			if (!(err instanceof BadOp)) throw err
			throw invalid('invalid_edit', 'No se pudo aplicar la edición: no se ha guardado nada', [
				issue('bad_value', err.message, 'Lee la plantilla con get_display_template y revisa la ruta', `/ops/${n}`),
			])
		}
	})
	return next
}

type Deps = Pick<DisplayDeps, 'repo' | 'presence' | 'outbox'> & { assets: DisplayAssetRepository }

// Edita por partes la plantilla activa (u otra guardada): se valida entera y se guarda de una vez, o nada.
export class EditTemplateV2 {
	constructor(private readonly deps: Deps) {}

	async execute(actor: Actor, hardwareId: string, ops: readonly EditOp[], templateId?: string) {
		const { repo, assets, presence, outbox } = this.deps
		const d = await findV2(repo, actor, hardwareId)
		const id = templateId ?? d.activeTemplateId
		const current = (await repo.listTemplatesV2(d.id)).find((t) => t.template.id === id)
		if (!current) throw NotFound('Plantilla')
		const next = applyOps(current.template, ops)
		if (next.id !== id)
			throw invalid('invalid_edit', 'Editar no cambia el id', [
				issue('bad_value', 'El id no se puede cambiar', 'Para otra plantilla usa set_template_v2', '/id'),
			])
		const template: TemplateV2 = await assertTemplate(assets, d, next)
		const saved = await repo.saveTemplateV2(d.id, template, MAX_TEMPLATES_PER_DISPLAY, current.version)
		const active = saved.activeTemplateId === id
		if (active) await outbox.publish(d.id, { kind: 'resync' })
		if (active && saved.prunedVars.length) await outbox.publish(d.id, { kind: 'vars', keys: null })
		return {
			deviceId: d.hardwareId,
			templateId: id,
			version: current.version + 1,
			rev: templateRev(stripUi(template)),
			active,
			prunedVars: active ? saved.prunedVars : [],
			online: await presence.isOnline(d.id),
			layers: template.layers.map((l) => ({ id: l.id, items: l.items.length })),
		}
	}
}
