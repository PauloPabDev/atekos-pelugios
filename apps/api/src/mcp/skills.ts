import { readFileSync } from 'node:fs'

// Las skills del MCP: Markdown en docs/metadisplay2/skills (tsup lo copia junto a main.js). La misma lista sirve a
// list_skills/get_skill, a los prompts y a los recursos; test/mcp-skills.test.ts valida cada ejemplo.
export const SKILLS = [
	{
		name: 'flujo-de-trabajo',
		title: 'Flujo de trabajo y configuración de la pantalla',
		description:
			'Empieza por aquí: validar, ver, aplicar, editar por partes, estado en vivo, brillo, constantes y tokens.',
	},
	{
		name: 'estructura-y-coordenadas',
		title: 'Estructura de una plantilla y coordenadas',
		description: 'El JSON de una plantilla, el lienzo, la rotación, las variables, las expresiones y los textos.',
	},
	{
		name: 'capas-imagenes-pixel-art',
		title: 'Capas, imágenes, transparencia y pixel-art',
		description: 'Orden de capas, alfa, recorte, erase, sprite, pixels, assets subidos y fotogramas.',
	},
	{
		name: 'animaciones-y-botones',
		title: 'Animaciones controladas con botones',
		description: 'Disparadores de botón, cycle para rotar capas, fotogramas de imagen y líneas de tiempo.',
	},
	{
		name: 'logica',
		title: 'Lógica: condiciones, bucles, funciones, listas y azar',
		description: 'if/then/else, for, functions, defs, lists, rand y seed (MetaDisplay 2.1).',
	},
	{
		name: 'juegos',
		title: 'Construir un videojuego',
		description: 'Bucle de juego con on:frame, colisiones y marcador, con un Flappy completo.',
	},
	{
		name: 'datos-mensajes-eventos',
		title: 'Datos, mensajes, eventos y controles del panel',
		description: 'set_vars, send_event, send hacia el servidor, webhooks, constantes y ui (inputs, presets, botones).',
	},
] as const

export const SKILL_NAMES = SKILLS.map((s) => s.name)
export const skillUri = (name: string) => `atekos://skill/${name}.md`

const dir = new URL(
	import.meta.url.endsWith('.ts') ? '../../../../docs/metadisplay2/skills/' : './skills/',
	import.meta.url,
)
const cache = new Map<string, string>()
export function skillText(name: (typeof SKILL_NAMES)[number]) {
	let text = cache.get(name)
	if (!text) cache.set(name, (text = readFileSync(new URL(`${name}.md`, dir), 'utf8')))
	return text
}
