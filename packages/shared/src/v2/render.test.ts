/// <reference types="node" />
// Vectores de conformidad de render y semántica (formato en MetaDisplay-C6/protocol-v2/conformance/README.md).
// Las expectativas de variables y eventos se escriben a mano; MDP2_WRITE_VECTORS=1 solo regenera los `frame`
// (en la copia vendorizada y en la autorizada). Revisa las imágenes antes de dar por buenos fotogramas nuevos.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { decodeBase64, encodeBase64 } from '../image'
import type { Frame } from './compose'
import { createEngine } from './engine'
import type { Value } from './expr'
import type { AssetMessage, TemplateV2 } from './schemas'
import { validateTemplate, type AssetMeta } from './validate'

interface Step {
	advance?: number
	online?: boolean
	vars?: Record<string, Value>
	mode?: 'set' | 'replace'
	event?: { name: string; v?: Record<string, Value> }
	button?: { n: number; edge: 'down' | 'up' }
	cmdBrightness?: number // `cmd brightness`: fija el base
	load?: TemplateV2 // activa otra plantilla (motor nuevo con el estado previo, §8)
	expectVars?: Record<string, Value>
	expectSends?: unknown[]
	expectBrightness?: number
	expectAlerts?: unknown[]
	frame?: { w?: number; h?: number; rle?: string; blended?: boolean }
}
export interface Vector {
	name: string
	template: TemplateV2
	assets?: AssetMessage[]
	now?: number
	tzOffset?: number
	baseBrightness?: number
	steps: Step[]
}

// tiradas [u16 nº][u16 rgb565] big-endian
function encodeFrame({ w, h, pixels, blended }: Frame) {
	const out: number[] = []
	for (let i = 0; i < pixels.length;) {
		const c = pixels[i]!
		let n = 1
		while (n < 65535 && pixels[i + n] === c) n++
		out.push(n >> 8, n & 255, c >> 8, c & 255)
		i += n
	}
	return { w, h, rle: encodeBase64(Uint8Array.from(out)), blended }
}

function decodeFrame(rle: string, size: number) {
	const bytes = decodeBase64(rle)!
	const out = new Uint16Array(size)
	let o = 0
	for (let i = 0; i < bytes.length; i += 4) {
		const n = (bytes[i]! << 8) | bytes[i + 1]!
		out.fill((bytes[i + 2]! << 8) | bytes[i + 3]!, o, (o += n))
	}
	expect(o).toBe(size)
	return out
}

function replay(v: Vector, write: boolean) {
	const assets = Object.fromEntries((v.assets ?? []).map((a) => [a.id, a]))
	const options = { assets, now: v.now, tzOffset: v.tzOffset }
	let engine = createEngine(v.template, { ...options, baseBrightness: v.baseBrightness })
	const sends: unknown[] = []
	const alerts: unknown[] = []
	v.steps.forEach((s, n) => {
		const at = `${v.name} paso ${n}`
		if (s.load) {
			const valid = validateTemplate(s.load, { assets: Object.fromEntries((v.assets ?? []).map((a) => [a.id, a])) })
			expect(valid.ok ? [] : valid.issues, at).toEqual([])
			engine = createEngine(s.load, { ...options, baseBrightness: engine.baseBrightness, previous: engine.state() })
		}
		if (s.cmdBrightness !== undefined) engine.setBaseBrightness(s.cmdBrightness)
		if (s.advance !== undefined) engine.advance(s.advance)
		if (s.online !== undefined) engine.setOnline(s.online)
		if (s.vars) engine.setVars(s.mode ?? 'set', s.vars)
		if (s.event) engine.event(s.event.name, s.event.v)
		if (s.button) engine.button(s.button.n, s.button.edge)
		sends.push(...engine.takeSends())
		alerts.push(...engine.takeAlerts())
		if (s.expectVars) {
			const vars = engine.vars()
			for (const [k, want] of Object.entries(s.expectVars)) {
				const got = vars[k] ?? null
				if (typeof want === 'number' && typeof got === 'number') expect(got, `${at}: ${k}`).toBeCloseTo(want, 9)
				else expect(got, `${at}: ${k}`).toBe(want)
			}
		}
		if (s.expectSends) expect(sends.splice(0), at).toEqual(s.expectSends)
		if (s.expectAlerts) expect(alerts.splice(0), at).toEqual(s.expectAlerts)
		if (s.expectBrightness !== undefined) expect(engine.brightness, at).toBe(s.expectBrightness)
		if (!s.frame) return
		const frame = engine.render()
		if (write) s.frame = encodeFrame(frame)
		else {
			expect([frame.w, frame.h, frame.blended], at).toEqual([s.frame.w, s.frame.h, s.frame.blended])
			// píxel a píxel, decodificando el vector como lo hará el firmware
			const want = decodeFrame(s.frame.rle!, frame.w * frame.h)
			const bad = frame.pixels.findIndex((c, i) => c !== want[i])
			expect(bad, `${at}: píxel ${bad % frame.w},${Math.floor(bad / frame.w)}`).toBe(-1)
		}
	})
	expect(engine.errors, `${v.name}: errores del motor`).toBe(0)
}

// un paso por línea
const serialize = ({ steps, ...head }: Vector) =>
	`{\n${Object.entries(head)
		.map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`)
		.join(',\n')},\n"steps":[\n${steps.map((s) => JSON.stringify(s)).join(',\n')}\n]}\n`

// entero o nada: otros procesos leen estos ficheros mientras se regeneran
function writeAtomic(path: string, content: string) {
	writeFileSync(`${path}.tmp`, content)
	renameSync(`${path}.tmp`, path)
}

const local = fileURLToPath(new URL('./__vectors__/render/', import.meta.url))
const source = fileURLToPath(new URL('../../../../../MetaDisplay-C6/protocol-v2/', import.meta.url))
const write = !!process.env.MDP2_WRITE_VECTORS
const files = readdirSync(local).filter((f) => f.endsWith('.json'))

describe('vectores de render', () => {
	it('hay al menos 40 escenarios', () => expect(files.length).toBeGreaterThanOrEqual(40))

	it.each(files)('%s', (file) => {
		const v = JSON.parse(readFileSync(local + file, 'utf8')) as Vector
		expect(`${v.name}.json`).toBe(file)
		const meta: Record<string, AssetMeta> = Object.fromEntries((v.assets ?? []).map((a) => [a.id, a]))
		const valid = validateTemplate(v.template, { assets: meta })
		expect(valid.ok ? [] : valid.issues).toEqual([])
		replay(v, write)
		if (!write) return
		writeAtomic(local + file, serialize(v))
		if (existsSync(source)) {
			mkdirSync(source + 'conformance/render', { recursive: true })
			writeAtomic(`${source}conformance/render/${file}`, serialize(v))
		}
	})

	it.skipIf(!existsSync(source) || write)('las copias vendorizadas son idénticas a las autorizadas', () => {
		const theirs = readdirSync(source + 'conformance/render').filter((f) => f.endsWith('.json'))
		expect(theirs.sort()).toEqual([...files].sort())
		for (const f of files)
			expect(readFileSync(local + f, 'utf8') === readFileSync(`${source}conformance/render/${f}`, 'utf8'), f).toBe(true)
	})
})
