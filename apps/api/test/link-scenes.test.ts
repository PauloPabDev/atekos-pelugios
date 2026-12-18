import { describe, expect, it } from 'vitest'
import { LINK_KINDS, LINK_SCENES, type LinkKind } from '@atekos/shared'
import { validateTemplate } from '@atekos/shared/v2'

describe('escenas de los enlaces', () => {
	it.each(Object.keys(LINK_KINDS) as LinkKind[])('%s: válida y manda el evento de su tipo', (kind) => {
		const scene = LINK_SCENES[kind]
		expect(validateTemplate(scene)).toMatchObject({ ok: true })
		expect(JSON.stringify(scene.rules)).toContain(`"send":"${LINK_KINDS[kind].event}"`)
	})
})
