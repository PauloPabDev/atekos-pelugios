import { expect, test } from 'vitest'
import { colorName, contrast, INK, MANGO, screenColor, TONES } from './color'

test('la tinta se lee sobre cualquier color que mande la pantalla', () => {
	const steps = [0, 0x33, 0x66, 0x99, 0xcc, 0xff].map((n) => n.toString(16).padStart(2, '0'))
	for (const r of steps)
		for (const g of steps)
			for (const b of steps) expect(contrast(INK, screenColor(`#${r}${g}${b}`))).toBeGreaterThanOrEqual(4.5)
})

test('los tonos claros no se tocan y sin color es mango', () => {
	expect(screenColor('#FFC93D')).toBe(MANGO)
	expect(screenColor('#f4f1ff')).toBe('#f4f1ff')
	for (const bad of [undefined, '', 'rojo', '#fff', 3]) expect(screenColor(bad)).toBe(MANGO)
})

test('un color conocido se dice por su nombre', () => {
	expect(TONES.map(([, hex]) => colorName(hex))).toEqual(TONES.map(([name]) => name))
	expect(colorName('#ff0000')).toBe('#FF0000')
})
