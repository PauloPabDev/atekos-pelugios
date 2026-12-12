/// <reference types="node" />
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { assetHash, sha256Hex, utf8Encode } from './canon'

describe('sha256', () => {
	it.each([
		['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
		['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
		[
			'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
			'248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
		],
		['a'.repeat(1_000_000), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0'],
	])('vector conocido de %s.40', (input, hash) => expect(sha256Hex(input)).toBe(hash))

	it('coincide con node:crypto en todos los tamaños de relleno', () => {
		for (let n = 0; n < 200; n++) {
			const data = new Uint8Array(randomBytes(n))
			expect(sha256Hex(data)).toBe(createHash('sha256').update(data).digest('hex'))
		}
	})

	it('codifica UTF-8 como Node, incluidos sustitutos sueltos', () => {
		for (const s of ['a', 'ñ', '€', '😀', '\ud800', 'x\udfffy'])
			expect([...utf8Encode(s)]).toEqual([...Buffer.from(s, 'utf8')])
	})

	it('assetHash rechaza base64 roto', () =>
		expect(() => assetHash({ fmt: 'idx', z: 'none', w: 1, h: 1, n: 1, data: '!!' })).toThrow())
})

// shared también corre en el navegador
it('el código de v2 no usa APIs de Node', () => {
	const dir = new URL('./', import.meta.url)
	for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')))
		expect(readFileSync(new URL(file, dir), 'utf8'), file).not.toMatch(/from 'node:|\bBuffer\b|\brequire\(|process\./)
})
