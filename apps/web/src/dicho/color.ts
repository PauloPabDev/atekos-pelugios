// El color de la pantalla pintando el fondo de la app. La tinta (#15102b) tiene que leerse siempre encima, así que
// cualquier color que llegue se sube en oklch hasta claridad 0,78 sin perder el tono.
export const INK = '#15102b'
export const MANGO = '#ffc93d'
export const MIN_L = 0.78

/** Los seis tonos que se sugieren; se puede escoger cualquier otro */
export const TONES: readonly (readonly [name: string, hex: string])[] = [
	['mango', MANGO],
	['coral', '#ff8a70'],
	['menta', '#6be6b8'],
	['azul cielo', '#86ccff'],
	['lila', '#cdb0ff'],
	['blanco luna', '#f4f1ff'],
]

export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)

/** Cómo se dice un color: el nombre si es uno de los seis; si no, su código */
export const colorName = (v: string) => TONES.find(([, hex]) => hex === v.toLowerCase())?.[0] ?? v.toUpperCase()

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const gamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
const rgb = (hex: string) => [1, 3, 5].map((i) => linear(parseInt(hex.slice(i, i + 2), 16) / 255)) as Triple
type Triple = [number, number, number]

export function oklab(hex: string): Triple {
	const [r, g, b] = rgb(hex)
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
	]
}

function fromOklab([L, a, b]: Triple): Triple {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
	return [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	]
}

/** `value` listo para ser fondo; sin color válido, mango */
export function screenColor(value: unknown): string {
	if (!isHex(value)) return MANGO
	const [L, a, b] = oklab(value)
	if (L >= MIN_L) return value.toLowerCase()
	// se quita croma hasta que quepa en sRGB: así no se pierde la claridad pedida
	let out: Triple = [1, 1, 1]
	for (let k = 1; k >= 0; k -= 0.02) {
		out = fromOklab([MIN_L, a * k, b * k])
		if (out.every((c) => c >= -0.0001 && c <= 1.0001)) break
	}
	return `#${out
		.map((c) => Math.round(gamma(Math.min(1, Math.max(0, c))) * 255))
		.map((n) => n.toString(16).padStart(2, '0'))
		.join('')}`
}

const luminance = (hex: string) => {
	const [r, g, b] = rgb(hex)
	return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** Contraste WCAG entre dos colores */
export function contrast(x: string, y: string) {
	const [hi, lo] = [luminance(x), luminance(y)].sort((a, b) => b - a) as [number, number]
	return (hi + 0.05) / (lo + 0.05)
}
