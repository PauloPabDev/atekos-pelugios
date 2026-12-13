# Flujo de trabajo y configuración de la pantalla

Una pantalla MetaDisplay 2 tiene: una **plantilla activa** (qué se dibuja y cómo reacciona), sus **assets** (imágenes), sus **vars** (datos en vivo) y sus **constantes** (datos propios de esa placa). El servidor guarda además hasta 100 plantillas como historial. Las plantillas y las imágenes se pueden desactivar con `set_enabled` sin borrarlas. La placa admite plantillas de hasta 40 KB (menos si son muchos elementos pequeños: entonces rechaza con `budget_exceeded`). Va en una base, **en horizontal**: diseña con `"screen": { "rot": 90 }` (320×172) salvo que el usuario pida otra cosa.

## Antes de tocar nada

1. `list_displays` para encontrar el `deviceId` (`md-` + 12 hex). Si no existe, `create_display { deviceId, name }`.
2. `get_display`: plantilla activa, `templates`, `vars`, `constants`, `assets`, `online` e `info`. En `info.caps.ext` ≥ 1 la placa admite lo de 2.1; sin `info` todavía no se sabe y el servidor acepta. **Antes de mandar una plantilla grande** (o muchas imágenes) mira `info.limits` (`tpl` = bytes de plantilla sin `ui`, `assets`, `vars`…) y `info.mem` (firmware 2.3, en bytes, medido al informar: `heap` RAM libre, `block` mayor bloque libre, `fs` almacenamiento libre, `arena` memoria para la plantilla compilada). `send_display_command { "type": "display.info" }` la refresca.

## Crear: validar, ver, aplicar

1. Si hay imágenes, `upload_asset_v2` **antes** que la plantilla.
2. `validate_template_v2`: corrige cada `issue` (`path` dice dónde, `hint` cómo).
3. `preview_display { deviceId, template }`: devuelve el PNG. Míralo de verdad: recortes, solapes, contraste. Con `t` (ms) ves una animación en otro instante y con `vars` pruebas estados.
4. `set_template_v2`: la guarda, la activa y la placa conectada la recibe.
5. `set_vars` para los datos. No vuelvas a subir la plantilla para cambiar un número.

```json plantilla
{ "id": "panel", "screen": { "rot": 90, "bg": "#0B1020" }, "vars": { "titulo": "Hola", "n": 0 },
  "layers": [
    { "id": "base", "items": [
      { "type": "text", "x": 160, "y": 30, "text": "{titulo}", "size": 24, "align": "center" },
      { "type": "text", "x": 160, "y": 76, "text": "{n}", "font": "pixel", "size": 44, "align": "center", "color": "#66F3BF" }
    ] }
  ] }
```

## Retocar por partes: edit_template

No reenvíes la plantilla entera. `edit_template { deviceId, ops }` aplica operaciones JSON Patch, valida el resultado y guarda todo o nada. En las rutas, una capa o un elemento se nombra por su `id` o por su índice, y `-` es el final. Con `templateId` editas otra guardada sin activarla.

```json ops
[
  { "op": "replace", "path": "/layers/base/items/1/color", "value": "#FFD93D" },
  { "op": "add", "path": "/vars/unidad", "value": "clientes" },
  { "op": "add", "path": "/layers/base/items/-", "value": { "type": "text", "x": 160, "y": 132, "text": "{unidad}", "size": 16, "align": "center" } },
  { "op": "add", "path": "/layers/-", "value": { "id": "marco", "items": [ { "type": "rect", "x": 4, "y": 4, "w": 312, "h": 164, "r": 10, "color": "#334155", "lw": 2 } ] } },
  { "op": "move", "from": "/layers/marco", "path": "/layers/0" }
]
```

## Estado en vivo

`get_display_state` devuelve lo que la placa tiene **ahora** (firmware 2.1): plantilla y `rev`, variables, listas, orden de capas cambiado por acciones, giro, brillo, fps, errores y segundos encendida. Si `online` es false, es el último conocido: mira `at`. `errors` > 0 señala expresiones imposibles, demasiadas acciones o un asset que falta.

```json estado
{ "type": "state", "tpl": { "id": "panel", "rev": "0123456789abcdef" }, "vars": { "titulo": "Hola", "n": 3 }, "lists": {}, "z": {}, "rot": 90, "brightness": 30, "fps": 20, "errors": 0, "uptime": 120 }
```

## Volver a una plantilla anterior

`get_display` lista las guardadas; `get_display_template { deviceId, templateId }` enseña una; `update_display { deviceId, activeTemplateId }` la vuelve a enviar.

## Configurar la placa

- **Brillo:** `send_display_command` con `{ "type": "display.brightness", "percent": 30 }` (0–50).

```json comando
{ "type": "display.brightness", "percent": 30 }
```

- **Giro y hora local** (también por `send_display_command`): `{ "op": "rotate", "rot": 90 }` y `{ "op": "tz", "offset": -18000 }` (segundos respecto a UTC).

```json comando
{ "op": "tz", "offset": -18000 }
```

- **Constantes por placa:** `set_display_constants`. Sustituye el juego entero. La plantilla las declara en `vars` con un valor por defecto y el servidor manda el de cada pantalla. `set_vars` no las pisa.

```json constantes
{ "sitio": "Caja 2", "mesa": 7 }
```

- **Conectar una placa nueva:** `create_display_token { deviceId }` (solo si el usuario lo pide). El token se ve una sola vez: dáselo al usuario, que lo mete en la configuración de la placa. No lo guardes en variables ni plantillas. Se revoca en la web.

No existe ninguna herramienta que borre la pantalla: eso lo hace su dueño en la web.
