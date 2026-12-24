# Guía de uso de MetaDisplay 2.1

Cómo manejar tus pantallas desde la web y desde una IA conectada por MCP. El detalle técnico está en el [contrato](CONTRATO.md) (§18: lo nuevo de 2.1) y en [`../MCP.md`](../MCP.md).

## Lo básico

- Una pantalla tiene una **plantilla activa** (lo que dibuja y cómo reacciona), **imágenes**, **variables** (datos en vivo) y **constantes** (datos propios de esa placa).
- La placa va en una base, en horizontal: las plantillas nuevas nacen con `screen.rot` 90 (320×172) y así se le pide a la IA, salvo que digas otra cosa.
- La placa guarda una sola plantilla. El servidor conserva hasta 16 por pantalla como historial.
- Lo de 2.1 (rotar capas, listas, bucles, funciones, juegos, estado en vivo) pide **firmware 2.1**. A una placa anterior no se le manda: verás `unsupported_by_device`.

## Panel web

En *Pantallas*, abre la tuya. Las pestañas:

| Pestaña | Para qué |
|---|---|
| En vivo | Lo que se ve ahora y la memoria de la placa (topes y, con firmware 2.3, RAM y almacenamiento libres). |
| Control | Los controles que declara la plantilla (variables, atajos, eventos) y las constantes de la placa. |
| Editor | Dibujar por capas o editar el código, con vista previa. |
| Historial | Plantillas guardadas: verlas y volver a enviarlas. |
| Datos, Programas, Actividad | Variables a mano, acciones programadas y eventos de la placa. |
| Ajustes, Ayuda | Nombre y configuración; referencia. |

## Conectar una placa

1. Crea la pantalla con el `md-…` que muestra la placa.
2. Crea su token: en *Tokens*, alcance `display:connect` y esa pantalla (o pídeselo a la IA, si al conectarla marcaste «Crear tokens de conexión»).
3. Ponlo en la configuración de la placa. El valor **se ve una sola vez**; si lo pierdes, revoca ese y crea otro.

## Usarlo con una IA (MCP)

Añade el servidor `https://<tu-dominio>/api/v1/mcp` en tu asistente y autoriza en la web ([cómo](../MCP.md#conectar-un-cliente)). Pide, por ejemplo:

- «Haz un marcador para la barra con el turno en grande; el botón pasa al siguiente.»
- «Dibuja un gato pixel-art de 16×16 y que parpadee.»
- «Monta un Flappy y ponme un control para la velocidad.»
- «Cambia solo el color del título.» (edita por partes, sin rehacer la plantilla)
- «¿Qué tiene ahora la pantalla de la caja?» (estado en vivo)
- «Pon la constante `mesa` = 7 en esta placa y baja el brillo al 20 %.»
- «Créame el token de conexión de esta pantalla.»

Para conectar tu IA, abre *IA* en la web: tiene la dirección y los pasos para Claude, ChatGPT, Claude Code, Codex, Cursor y VS Code. La IA puede crear y configurar pantallas, pero **no puede borrarlas**. De tokens solo crea los de conexión de una pantalla (máximo 10 por hora). Ojo: el token aparece en la conversación; si no quieres eso, créalo en la web. **Desconectar la app no revoca los tokens que creó**: se revocan en *Tokens* (salen como «MCP · nombre»).

## Skills

Son guías por tema que la IA lee para hacerlo bien. Están en la carpeta [`skills/`](skills/) y el servidor MCP las da como herramientas (`list_skills`, `get_skill`), prompts y recursos (`atekos://skill/<nombre>.md`):

| Skill | Trata de |
|---|---|
| [flujo-de-trabajo](skills/flujo-de-trabajo.md) | Validar, ver, aplicar, editar por partes, estado y configuración. |
| [estructura-y-coordenadas](skills/estructura-y-coordenadas.md) | El JSON de una plantilla, lienzo y expresiones. |
| [capas-imagenes-pixel-art](skills/capas-imagenes-pixel-art.md) | Capas, transparencia, sprites e imágenes. |
| [animaciones-y-botones](skills/animaciones-y-botones.md) | Botones, rotar capas, fotogramas y líneas de tiempo. |
| [logica](skills/logica.md) | Condiciones, bucles, funciones, listas y azar. |
| [juegos](skills/juegos.md) | Un videojuego completo. |
| [datos-mensajes-eventos](skills/datos-mensajes-eventos.md) | Datos, eventos, webhooks y controles del panel. |

## Variables

Se declaran en `vars` con su valor inicial y se cambian sin reenviar la plantilla (panel, `set_vars` o `PATCH /api/v1/displays/:deviceId/vars`). Mandar `null` devuelve el valor inicial. Las listas reciben un arreglo de números. Con `ui.inputs` la plantilla pone etiqueta y tipo de control a cada una.

Con `ui.frase` (≤ 240 caracteres) la plantilla se dice en una frase con sus datos entre llaves: «Hoy van {total} en {pedidos} pedidos.» La web la muestra así y cada dato se toca y se cambia; lo que la frase no nombra sale debajo. Sin frase, la web la arma con las etiquetas. Quien crea una plantilla (persona o IA) debe escribirla.

## Botones

La plantilla decide qué hace cada uno con reglas `btn0.short`, `btn0.long`, `btn0.down`… El caso típico, «la capa de arriba baja y aparece la anterior», es la acción `cycle`. Con `send` el botón avisa al servidor y, con un webhook, a tu sistema.

## Juegos

Se programan en la propia plantilla (regla `on: frame`, listas, funciones) y corren en la placa, sin depender de la red. La skill [juegos](skills/juegos.md) trae un Flappy completo; también está como ejemplo en el editor.

## Constantes por placa

Para lo que cambia de una placa a otra con la misma plantilla (nombre del sitio, número de mesa). Hasta 32, texto, número o booleano. Declara cada una en `vars` con un valor por defecto: el servidor manda el de cada pantalla. Cambiar o borrar variables no las toca. Además, `$id` y `$uid` identifican la placa.

```bash
curl -X PUT https://<tu-dominio>/api/v1/displays/md-34B7DA01ABCD/constants \
  -H 'authorization: Bearer <token con displays:write>' -H 'content-type: application/json' \
  -d '{"constants":{"sitio":"Caja 2","mesa":7}}'
```

## API (REST, `/api/v1/displays/:deviceId`)

Con sesión o un token `displays:write`.

| Ruta | Qué hace |
|---|---|
| `GET /state` | `{ online, state, at }`: lo último que dijo la placa (o `null`). Si está conectada, le pide otro (como mucho cada 2 s): vuelve a consultar para verlo. |
| `GET /constants` · `PUT /constants` | `{ constants }`. El `PUT` sustituye el juego entero. |
| `GET /templates` · `GET /templates/:templateId` | Las guardadas, completas. |
| `PATCH /` `{ activeTemplateId }` | Activa y envía una guardada (la activa, la reenvía). 422 si la placa no la admite. |

## Varias plantillas e imágenes

- **Historial**: sube varios `.json` a la vez (se guardan sin enviarse; un id repetido se guarda con sufijo), desactiva o borra. Hasta 100 por pantalla.
- **Datos → Imágenes**: sube varias a la vez, edita (id, archivo o tamaño), desactiva o borra. Las activas van a la placa (32 y 1 MB); las desactivadas solo se guardan.
- **Tamaño de una plantilla**: la placa con firmware 2.2 admite 40 KB. Si tiene muchísimos elementos pequeños puede rechazarla antes (`budget_exceeded`).
