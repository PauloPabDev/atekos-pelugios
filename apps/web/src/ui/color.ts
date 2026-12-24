// Los seis tonos del design system para las variables de color; se puede escoger cualquier otro
export const TONES: readonly (readonly [name: string, hex: string])[] = [
	['Verde', '#8fd3b6'],
	['Rosado', '#f6b3cf'],
	['Celeste', '#a9d8ea'],
	['Salmón', '#f7b2a0'],
	['Lila', '#c9b8f0'],
	['Blanco', '#ffffff'],
]

export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
