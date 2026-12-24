import {
	ACTION_VERBS,
	BUILTINS,
	Element,
	FONTS,
	FUNCTION_NAMES,
	LIMITS,
	selectFont,
	type ElementType,
	type IssueCode,
	type TemplateV2,
} from '@atekos/shared/v2'

// Guía corta de MetaDisplay 2 para quien escribe plantillas (humano o IA): get_display_guide y atekos://guide/mdp2.md.
// Todo lo que puede salir de @atekos/shared/v2 sale de ahí; test/mcp-guide.test.ts valida cada ejemplo.
export const GUIDE_V2_URI = 'atekos://guide/mdp2.md'

// Records completos: un elemento o un código de error nuevo sin explicar no compila.
const ELEMENTS: Record<ElementType, string> = {
	pixels: 'píxeles sueltos; pts [[x,y],…] literales',
	sprite: 'pixel-art; rows ["..##.",…], pal {"#":"#fff"}',
	line: 'línea; cap butt|round, dash [on,off]',
	rect: 'rectángulo; x,y = esquina superior izquierda, r = radio de las esquinas',
	circle: 'círculo; x,y = centro',
	ellipse: 'elipse; x,y = centro',
	arc: 'arco o anillo; start/end en grados (0 = las 3, crecen en horario), r o rx+ry, fill = cuña',
	poly: 'polígono o polilínea; pts literales, closed',
	path: 'trazo SVG en d: M L H V Q C Z (sin A, S, T); admite huecos {expr}',
	text: 'texto; align left|center|right respecto a x, w recorta, wrap+lines parte, scroll px/s',
	image: 'imagen subida con upload_asset_v2; asset = su id, frame elige fotograma, flip x|y|xy',
}
const ERRORS: Record<IssueCode, string> = {
	expr_syntax: 'Expresión mal escrita: paréntesis, comillas simples para textos, sin punto y coma.',
	expr_unknown_fn: 'La función no existe: usa solo las de la lista.',
	expr_too_long: `Máximo ${LIMITS.exprChars} caracteres y ${LIMITS.exprNodes} nodos: guarda parte en una variable.`,
	unknown_type: 'type de elemento o verbo de acción que no existe.',
	bad_value: 'Tipo equivocado o propiedad que no existe (no se admiten propiedades extra).',
	bad_range: 'Número literal fuera de rango.',
	bad_id: 'Id con mayúsculas, espacios o demasiado largo: minúsculas, números, - y _.',
	missing: 'Falta una propiedad obligatoria.',
	duplicate_id: 'Dos capas (u otros) con el mismo id.',
	duplicate_key: 'Clave repetida.',
	unknown_layer: 'front/back/z apuntan a una capa que no existe.',
	unknown_asset: 'La imagen no está subida: upload_asset_v2 ANTES de guardar la plantilla.',
	unknown_timeline: 'play/pause/stop/seek apuntan a una línea de tiempo que no existe.',
	limit: 'Se pasa de un tope (ver Límites).',
	budget_exceeded: 'Demasiado coste para la pantalla: menos área, menos repeat o expresiones más simples.',
	asset_mismatch: 'Imagen corrupta: súbela de nuevo.',
	unsupported_by_device: 'La placa no sabe hacer eso (mira info.caps en get_display; lo de 2.1 pide caps.ext).',
	frag_invalid: 'Fallo de transporte con la placa: reintenta.',
	storage_failed: 'La placa no pudo guardarlo: borra assets o reinicia.',
}

// El ejemplo completo y las recetas, como datos: se validan en los tests.
export const EXAMPLE: TemplateV2 = {
	id: 'ventas',
	screen: { rot: 90, bg: '#0B1020', fps: 20 },
	vars: { ventas: 0, meta: 100 },
	layers: [
		{
			id: 'cifras',
			items: [
				{ type: 'text', x: 160, y: 8, text: 'VENTAS DE HOY', size: 16, color: '#9AA6D0', align: 'center' },
				{ type: 'circle', x: 86, y: 100, r: 56, color: '#1D2547', lw: 12 },
				{
					type: 'arc',
					x: 86,
					y: 100,
					r: 56,
					start: -90,
					end: '=-90+clamp(ventas/meta,0,1)*360',
					color: '#66F3BF',
					lw: 12,
				},
				{ type: 'text', x: 86, y: 84, text: '{ventas}', size: 32, align: 'center' },
				{ type: 'text', x: 236, y: 68, text: 'de {meta}', size: 16, color: '#9AA6D0', align: 'center' },
			],
		},
		{
			id: 'fiesta',
			show: '=ventas>=meta',
			opacity: '=0.6+wave(700)*0.4',
			items: [{ type: 'text', x: 236, y: 106, text: '¡META!', size: 32, color: '#66F3BF', align: 'center' }],
		},
	],
	rules: [{ on: 'btn0.short', do: [{ send: 'refrescar', data: { ventas: '=ventas' } }] }],
}

export const RECIPES: { title: string; template: TemplateV2 }[] = [
	{
		title: 'Reloj (hora local de la placa)',
		template: {
			id: 'reloj',
			screen: { rot: 90 },
			layers: [
				{
					id: 'hora',
					items: [
						{
							type: 'text',
							x: 160,
							y: 64,
							text: "{pad($hh,2,'0')}:{pad($mm,2,'0')}",
							font: 'pixel',
							size: 44,
							align: 'center',
						},
					],
				},
			],
		},
	},
	{
		title: 'Mensaje que aparece con send_event {"name":"aviso","v":{"msg":"Hola"}} y se va solo',
		template: {
			id: 'mensaje',
			screen: { rot: 90 },
			vars: { msg: '', visible: false },
			layers: [
				{
					id: 'nota',
					show: '=visible',
					items: [
						{ type: 'rect', x: 16, y: 20, w: 288, h: 132, r: 10, fill: '#2E1A3A' },
						{ type: 'text', x: 28, y: 30, w: 264, wrap: true, lines: 4, text: '{msg}', size: 24 },
					],
				},
			],
			rules: [
				{
					on: 'event',
					name: 'aviso',
					do: [{ set: { visible: true } }, { after: 10000, id: 'fin', do: [{ set: { visible: false } }] }],
				},
			],
		},
	},
	{
		title: 'Animación sin servidor: repeat ($i), loop y wave',
		template: {
			id: 'olas',
			screen: { rot: 90 },
			layers: [
				{
					id: 'puntos',
					items: [
						{
							type: 'circle',
							repeat: 7,
							x: '=40+$i*40',
							y: '=86+sin(loop(1500)*360+$i*45)*40',
							r: 8,
							fill: '=hsv($i*50,1,1)',
						},
					],
				},
			],
		},
	},
]

const json = (v: unknown) => `\`\`\`json\n${JSON.stringify(v)}\n\`\`\``
const COMMON = ['type', 'show', 'alpha', 'erase', 'id', 'repeat']

function elementRows() {
	return Element.options.map((schema) => {
		const type = [...schema.shape.type.values][0] as ElementType
		const props = Object.entries(schema.shape)
			.filter(([k]) => !COMMON.includes(k))
			// obligatorias en negrita
			.map(([k, v]) => (v.safeParse(undefined).success ? k : `**${k}**`))
		return `| \`${type}\` | ${props.join(', ')} | ${ELEMENTS[type]} |`
	})
}

const sizes = (font: (typeof FONTS)[number]) =>
	[...new Set(Array.from({ length: 80 }, (_, i) => selectFont(font, i + 1)).map((f) => f.data.size * f.k))].join(', ')

let cache: string | undefined
export function guideV2() {
	return (cache ??= `# MetaDisplay 2: guía para escribir plantillas

Esta es la referencia corta. Para aprender cada tema con ejemplos, list_skills y get_skill.

## Flujo
1. create_display (nace en protocolo 2) o list_displays.
2. upload_asset_v2 si hay imágenes (antes de la plantilla).
3. validate_template_v2 → corrige cada issue (path, code, message, hint) → preview_display (mira el PNG) → set_template_v2.
4. set_vars para los datos; send_event para disparar reglas. No re-subas la plantilla para cambiar un dato.

## Formato
La placa va en una base, en horizontal: diseña con screen.rot 90 (lienzo 320×172) salvo que el usuario pida otra cosa. Sin rot es 172×320 en vertical. Origen arriba a la izquierda, enteros; lo que sobra se recorta.

\`{ id, screen?: {rot?, bg?, fps?}, vars?: {nombre: valor inicial}, persist?: [nombres], layers: [{id, z?, show?, opacity?, x?, y?, clip?, items: [elemento]}], timelines?: {nombre: {dur, loop?, play?, tracks: [{var, keys: [[ms, valor]], ease?, loop?}]}}, rules?: [{on, if?, do: [acción], …}] }\`

Toda variable que uses debe tener valor inicial en vars. No mandes version ni rev: los pone el servidor. Capas de abajo arriba; el último elemento queda encima.

## Elementos
Comunes: show, alpha (0–1), erase (hueco en su capa), repeat (1–${LIMITS.repeat}, índice $i). Colores: #RGB, #RRGGBB, #RRGGBBAA o "none". Obligatorias en **negrita**. Formas cerradas: fill (interior), color (contorno), lw.

| type | propiedades | qué es |
|---|---|---|
${elementRows().join('\n')}

Texto: caja superior en y. Fuentes y tamaños (px): ${FONTS.map((f) => `${f} ${sizes(f)}`).join(' · ')}. Por defecto sans 14 → 12. Admite á é í ó ú ñ ¿ ¡ ° €; el resto sale como «?».

## Expresiones
- Una propiedad numérica, de color o booleana puede ser "=expr": "=ventas*2". pts y rows solo literales.
- text y path.d NO llevan «=»: llevan huecos {expr}: "Hola {nombre}". if y cond son expresiones (el «=» es opcional).
- Operadores: ! - * / % + < <= > >= == != && || ?: · Textos entre comillas simples. «+» concatena si un lado es texto.
- Funciones: ${FUNCTION_NAMES.join(', ')}.
- Predefinidas: ${BUILTINS.filter((b) => !/^\$b\d/.test(b)).join(' ')} $b0…$b15.

## Reglas y acciones
- on: start, connect, disconnect, frame (2.1), btn0.short|long|down|up (0–15), every (+ms ≥ 50), change (+var), when (+cond, al pasar a verdadera), event (+name).
- Acciones (${ACTION_VERBS.join(', ')}): {"set":{"a":1}} · {"inc":"n","by":1} · {"toggle":"f"} · {"front":"capa"} · {"z":"capa","to":5} · {"play":"tl"} · {"seek":"tl","to":0} · {"send":"nombre","data":{"k":"=a"}} (evento al servidor; con manage_actions llama a tu URL) · {"after":3000,"id":"x","do":[…]} · {"cancel":"x"} · {"brightness":40} · {"rotate":90}. Todas admiten "if".

## Novedades 2.1 (piden firmware 2.1; skills «logica», «juegos» y «datos-mensajes-eventos»)
- Acciones: {"cycle":["a","b"],"by":1} rota capas · {"if":"x>3","then":[…],"else":[…]} · {"for":"i","from":0,"to":4,"do":[…]} · {"call":"fn","args":{"x":1}} · {"put":"lista","i":0,"v":1} · {"fill":"lista","v":0} · {"seed":7}.
- Campos: lists {nombre: [0,0] | {size, fill}} (at('nombre',i), size('nombre')), defs {nombre: "expresión"}, functions {nombre: [acciones]}, ui (solo para el panel: no llega a la placa).
- rand(a,b), noise(x,s), hit(…rectángulos…), dist(…); $id y $uid; on:frame una vez por tick.
- Las constantes de cada pantalla (set_display_constants) llegan como variables.

## Novedades 2.4 (piden firmware 2.4: info.caps.ext ≥ 2; si no, unsupported_by_device)
- Escribe siempre ui.frase (≤ ${LIMITS.uiFrase} caracteres): la plantilla dicha en una frase natural, con cada dato entre llaves con el nombre de su variable, p. ej. «Hoy van {total} en {pedidos} pedidos.». La web muestra esa frase y la persona toca cada dato para cambiarlo. Un sí/no se ve como «sí», tachado cuando está apagado: escribe «Luz encendida: {luz}.».
- Documenta cada plantilla que hagas: ui.desc (≤ 160 caracteres, qué hace) y ui.inputs por variable (label, desc, tipo), y guarda las instrucciones largas con set_template_docs (Markdown ≤ 16 KB: variables y valores, eventos que acepta, botones, ejemplos). get_template_docs las lee junto con el resumen derivado de la plantilla: léelo antes de tocar una plantilla ajena. Las instrucciones nunca llegan a la placa.
- Alertas: {"alert":"low_signal","level":"warn","msg":"WiFi {rssi} dBm"} (code [a-z0-9_]{1,24}, level info|warn|error, msg ≤ ${LIMITS.alertMsgBytes} B, ≤ ${LIMITS.alerts} por plantilla). Llegan al servidor y al historial (list_display_events con kind "alert"); como mucho una por code cada 60 s. La placa también avisa sola (WiFi débil, poca memoria…).
- Brillo: screen.brightness (1–100, tope ${LIMITS.brightness} % por defecto) y la variable $brightness (lectura) además de {"brightness":40}.
- Botones simulados: press_button {press: "short"|"long"} dispara btn0.short|long como si se pulsara; sirve para probar. Con la placa sin conexión da 409 offline.
- Al cambiar de plantilla se borran los valores de variables que la nueva no declara; la respuesta trae prunedVars (las que se perdieron). Si las necesitas, vuelve a darles valor con set_vars.
- Acciones HTTP (manage_actions, hasta 10): una regla de la plantilla {"send":"venta","data":{"total":"=total"}} o una alerta llevan a una petición HTTPS del servidor. Ej. con token: {"on":"venta","name":"Registrar","method":"POST","url":"https://api.ejemplo.com/ventas","auth":{"type":"bearer","secret":"TOKEN"},"body":{"type":"json","content":{"total":"{{data.total}}"}}} o {"auth":{"type":"header","name":"X-Api-Key","secret":"CLAVE"}}. Huecos {{data.x}}, {{name}}, {{display}}, {{ts}} en url, query, cabeceras y cuerpo. «on» también admite "alert:<code>" y "alert:*". El secreto no se devuelve nunca (hasSecret). Prueba con manage_actions {test: id}. Con applyResponseVars una respuesta {"vars":{…}} actualiza la pantalla.

## Ejemplo completo
${json(EXAMPLE)}

Con set_vars {"ventas": 60} el anillo llega al 60 %. Una imagen se usa así (tras upload_asset_v2 con assetId "logo"): \`{"type":"image","asset":"logo","x":8,"y":8}\`.

## Recetas
${RECIPES.map((r) => `### ${r.title}\n${json(r.template)}`).join('\n\n')}

## Límites
Plantilla ${LIMITS.templateBytes / 1024} KB · ${LIMITS.layers} capas · ${LIMITS.elements} elementos (con repeat) · ${LIMITS.rules} reglas de ${LIMITS.actionsPerRule} acciones · ${LIMITS.vars} variables (texto ≤ ${LIMITS.varTextBytes} B) · ${LIMITS.assets} assets, ${LIMITS.assetBytes / 1024 / 1024} MB en total y w·h·n ≤ ${LIMITS.assetPixels} cada uno · área pintada ≤ ${LIMITS.areaFactor}× el lienzo.

Cada placa admite menos que eso. Antes de mandar una plantilla grande mira get_display.info: limits.tpl (bytes de plantilla sin ui), limits.vars, limits.assets, y mem {heap, block, fs, arena, state} en bytes (firmware 2.3: RAM y almacenamiento libres y memoria para la plantilla compilada).

## Errores comunes
${Object.entries(ERRORS)
	.map(([code, fix]) => `- \`${code}\`: ${fix}`)
	.join('\n')}

Más: el contrato completo (get_display_contract) y su JSON Schema.
`)
}
