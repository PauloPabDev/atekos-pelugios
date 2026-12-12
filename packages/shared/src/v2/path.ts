// `d` de path (CONTRATO §5.1): comandos absolutos y relativos; sale todo absoluto, entero y con H/V convertidos en L.
import { toInt } from './expr'

export type Point = [number, number]
export interface PathCommand {
	op: 'M' | 'L' | 'Q' | 'C' | 'Z'
	p: Point[] // controles y, al final, el destino
}
export interface ParsedPath {
	commands: PathCommand[] // las repeticiones implícitas cuentan como comandos
	error?: string // lo anterior al error sigue siendo dibujable
}

const ARGS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6, Z: 0 }
const clamp = (v: number) => Math.min(Math.max(v, -4096), 4095) // A.1 también para lo acumulado

export function parsePath(d: string): ParsedPath {
	const commands: PathCommand[] = []
	const tokens = d.match(/[A-Za-z]|[-+]?(?:\d+(?:\.\d*)?|\.\d+)|[^\s,]/g) ?? []
	let command = ''
	let x = 0
	let y = 0
	let start: Point = [0, 0]
	for (let i = 0; i < tokens.length;) {
		if (/^[A-Za-z]$/.test(tokens[i]!)) command = tokens[i++]!
		else if (command === 'M' || command === 'm') command = command === 'M' ? 'L' : 'l'
		const up = command.toUpperCase()
		const n = Object.hasOwn(ARGS, up) ? ARGS[up]! : -1
		if (n < 0) return { commands, error: `Comando de path no admitido «${command || tokens[i]}»` }
		if (commands.length === 0 && up !== 'M') return { commands, error: 'El path debe empezar por M' }
		if (up === 'Z') {
			;[x, y] = start
			commands.push({ op: 'Z', p: [[x, y]] })
			command = ''
			continue
		}
		const args = tokens.slice(i, i + n).map(Number)
		if (args.length < n || args.some(Number.isNaN)) return { commands, error: `Faltan números en «${command}»` }
		i += n
		const rel = command !== up
		const bx = rel ? x : 0
		const by = rel ? y : 0
		const p: Point[] = []
		if (up === 'H') p.push([clamp(bx + toInt(args[0]!)), y])
		else if (up === 'V') p.push([x, clamp(by + toInt(args[0]!))])
		else for (let k = 0; k < n; k += 2) p.push([clamp(bx + toInt(args[k]!)), clamp(by + toInt(args[k + 1]!))])
		;[x, y] = p[p.length - 1]!
		if (up === 'M') start = [x, y]
		commands.push({ op: up === 'H' || up === 'V' ? 'L' : (up as PathCommand['op']), p })
	}
	return { commands }
}
