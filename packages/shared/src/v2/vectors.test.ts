/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { assetHash, canonicalJson, templateRev, type AssetHashInput } from './canon'
import { compileExpr, compileText, createScope, evalExpr, evalText, type Value } from './expr'
import canon from './__vectors__/canon.json'
import exprCases from './__vectors__/expr.json'
import textCases from './__vectors__/text.json'

interface ExprCase {
	name: string
	src: string
	vars: Record<string, Value>
	builtins: Record<string, Value>
	timelines?: Record<string, { ms: number; playing: boolean }>
	errors?: number
	expect: { type: string; value: Value }
}

describe('vectores de conformidad', () => {
	it('hay al menos 250 casos de expresión', () => expect(exprCases.length).toBeGreaterThanOrEqual(250))

	it.each(exprCases as unknown as ExprCase[])('expr: $name', (c) => {
		const r = compileExpr(c.src)
		if (!r.ok) throw new Error(r.error.message)
		const scope = createScope({
			vars: c.vars,
			builtins: c.builtins,
			tl: (n) => c.timelines?.[n]?.ms ?? 0,
			playing: (n) => c.timelines?.[n]?.playing ?? false,
		})
		const got = evalExpr(r.expr, scope)
		expect(got).toBe(c.expect.value)
		expect(got === null ? 'null' : typeof got).toBe(c.expect.type)
		expect(scope.errors).toBe(c.errors ?? 0)
	})

	it.each(textCases)('texto: $name', (c) => {
		const r = compileText(c.src)
		if (!r.ok) throw new Error(r.error.message)
		const vars = c.vars as unknown as Record<string, Value>
		const builtins = c.builtins as unknown as Record<string, Value>
		expect(evalText(r.text, createScope({ vars, builtins }))).toBe(c.expect)
	})

	it.each(canon.rev)('rev: $name', (c) => {
		expect(canonicalJson(c.value)).toBe(c.canonical)
		expect(templateRev(c.value)).toBe(c.rev)
	})

	it.each(canon.asset)('asset: $name', (c) => expect(assetHash(c as AssetHashInput)).toBe(c.hash))

	// la fuente autorizada es MetaDisplay-C6; aquí va una copia idéntica
	const source = fileURLToPath(new URL('../../../../../MetaDisplay-C6/protocol-v2/', import.meta.url))
	const files = [
		...['expr', 'text', 'canon'].map((f) => [`conformance/${f}.json`, `${f}.json`]),
		...['ventas', 'bici', 'mensaje'].map((f) => [`examples/${f}.json`, `examples/${f}.json`]),
	]
	it.skipIf(!existsSync(source)).each(files)('%s es idéntico a la copia vendorizada', (original, copy) => {
		expect(readFileSync(new URL(`./__vectors__/${copy}`, import.meta.url), 'utf8')).toBe(
			readFileSync(source + original, 'utf8'),
		)
	})
})
