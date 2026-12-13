import { readdirSync, readFileSync } from 'node:fs'
import { DisplayCommand } from '@atekos/shared'
import {
	CmdMessage,
	StateMessage,
	renderPreview,
	validateTemplate,
	validateVars,
	type TemplateV2,
} from '@atekos/shared/v2'
import { describe, expect, it } from 'vitest'
import { SKILL_NAMES, skillText } from '../src/mcp/skills'
import { applyOps, EditOp } from '../src/modules/displays/application/mdp2/edit'

const dir = new URL('../../../docs/metadisplay2/skills/', import.meta.url)
const flappy = JSON.parse(
	readFileSync(new URL('../../../packages/shared/src/v2/__vectors__/examples/flappy.json', import.meta.url), 'utf8'),
) as unknown

const valid = (t: unknown, where: string) => {
	const r = validateTemplate(t)
	expect(r.ok ? [] : r.issues, where).toEqual([])
	return t as TemplateV2
}

describe('skills del MCP', () => {
	it('cada archivo está publicado y cada skill tiene su archivo', () => {
		expect(
			readdirSync(dir)
				.map((f) => f.replace(/\.md$/, ''))
				.sort(),
		).toEqual([...SKILL_NAMES].sort())
	})

	// Cada bloque dice qué es (```json plantilla, ops, vars…); las ops y las vars se prueban sobre la última plantilla.
	it.each(SKILL_NAMES)('%s: cada ejemplo JSON es válido', (name) => {
		const text = skillText(name)
		const blocks = [...text.matchAll(/```json *(\S*)\n([\s\S]*?)```/g)]
		expect(blocks.length).toBeGreaterThan(0)
		let template: TemplateV2 | undefined
		for (const [, kind, body] of blocks) {
			const json = JSON.parse(body!) as unknown
			const where = `${name}: ${kind} ${body!.slice(0, 60)}`
			if (kind === 'plantilla') {
				template = valid(json, where)
				const frame = renderPreview(template, { t: 700, now: 0, deviceId: 'md-0000000000a1' })
				expect(new Set(frame.pixels).size, where).toBeGreaterThan(1)
			} else if (kind === 'ops') valid(applyOps(template!, EditOp.array().parse(json)), where)
			else if (kind === 'vars' || kind === 'constantes') {
				const lists = Object.keys((kind === 'vars' && template?.lists) || {})
				const r = validateVars(json, { lists })
				expect(r.ok ? [] : r.issues, where).toEqual([])
			} else if (kind === 'estado') StateMessage.parse(json)
			else if (kind === 'comando') {
				const op = 'op' in (json as object)
				if (op) CmdMessage.parse({ ...(json as object), type: 'cmd' })
				else DisplayCommand.parse(json)
			} else if (kind === 'hooks') expect(json, where).toEqual([{ event: expect.any(String), url: expect.any(String) }])
			else expect.fail(`${name}: bloque json sin clase conocida («${kind}»)`)
		}
	})

	it('el juego de ejemplo es el Flappy del motor', () => {
		const block = /```json plantilla\n([\s\S]*?)```/.exec(skillText('juegos'))![1]!
		expect(JSON.parse(block)).toEqual(flappy)
	})
})
