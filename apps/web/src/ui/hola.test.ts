import { expect, test } from 'vitest'
import { validateTemplate } from '@atekos/shared/v2'
import { HOLA } from './hola'

test('«Hola, mundo» es una plantilla válida', () => {
	expect(validateTemplate(HOLA)).toMatchObject({ ok: true })
})
