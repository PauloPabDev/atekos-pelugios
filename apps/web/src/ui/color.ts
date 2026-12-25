// Los seis colores del design system para las variables de color; se puede escoger cualquier otro
export const TONES: readonly (readonly [name: string, hex: string])[] = [
	['Mostaza', '#d9a21b'],
	['Esmeralda', '#0a5c42'],
	['Rojo', '#b3261e'],
	['Azul', '#1f5fad'],
	['Negro', '#141414'],
	['Blanco', '#fffdf7'],
]

export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
