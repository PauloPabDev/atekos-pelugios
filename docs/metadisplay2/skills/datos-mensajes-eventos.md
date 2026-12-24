# Datos, mensajes, eventos y controles del panel

## Del servidor a la pantalla

- `set_vars { deviceId, vars }`: cambia datos; la pantalla repinta. Mezcla por defecto, `replace: true` sustituye todo, `null` devuelve el valor inicial. Texto ≤ 200 bytes; un arreglo de números solo para una lista declarada.
- `send_event { deviceId, name, v? }`: dispara las reglas `{ "on": "event", "name": … }`; `v` se aplica antes. No se encola: sin conexión → `device_offline`.
- **Constantes** (`set_display_constants`): datos propios de cada placa; llegan como variables y mandan sobre ellas.
- `$id` es el `deviceId` y `$uid` un número propio de la placa.
- Las variables de `persist` (un récord) las lleva la placa sola: no las mandes salvo para cambiarlas a propósito.

## De la pantalla al servidor

La acción `{ "send": "nombre", "data": { "k": "=a" } }` crea un evento (≤16 claves; como mucho 10 por segundo). Se ve con `list_display_events`. Con `manage_webhooks` el servidor lo reenvía a tu URL https, firmado; si respondes `{ "vars": { … } }` se aplican a la pantalla: ese es el ciclo botón → servidor → pantalla.

```json hooks
[ { "event": "pedido", "url": "https://example.com/hooks/pedido" } ]
```

## Plantilla de ejemplo

```json plantilla
{ "id": "turnos", "screen": { "rot": 90 }, "vars": { "turno": 1, "msg": "", "ver": false, "color": "#66F3BF", "sitio": "Recepción" },
  "layers": [
    { "id": "base", "items": [
      { "type": "text", "x": 160, "y": 12, "text": "{sitio}", "size": 24, "align": "center" },
      { "type": "text", "x": 160, "y": 48, "text": "{turno}", "font": "pixel", "size": 44, "align": "center", "color": "=color" }
    ] },
    { "id": "aviso", "show": "=ver", "items": [
      { "type": "rect", "x": 8, "y": 102, "w": 304, "h": 66, "r": 10, "fill": "#2E1A3A" },
      { "type": "text", "x": 18, "y": 108, "w": 284, "wrap": true, "lines": 3, "text": "{msg}", "size": 16 }
    ] }
  ],
  "rules": [
    { "on": "event", "name": "aviso", "do": [ { "set": { "ver": true } }, { "after": 8000, "id": "fin", "do": [ { "set": { "ver": false } } ] } ] },
    { "on": "btn0.short", "do": [ { "inc": "turno" }, { "send": "pedido", "data": { "turno": "=turno", "placa": "=$id" } } ] }
  ],
  "ui": { "title": "Turnos", "frase": "Vamos en el turno {turno}. Dice {msg} en {color}.",
    "inputs": {
      "turno": { "label": "Turno", "type": "number", "min": 0, "max": 999, "step": 1 },
      "msg": { "label": "Mensaje", "type": "text" },
      "color": { "label": "Color", "type": "color" },
      "sitio": { "label": "Sitio", "type": "list", "options": ["Recepción", "Caja"] }
    },
    "presets": [
      { "name": "Cerrado", "event": "aviso", "vars": { "msg": "Volvemos en 5 minutos" } },
      { "name": "Reiniciar turnos", "vars": { "turno": 1 } }
    ],
    "buttons": { "btn0.short": "Siguiente turno" } } }
```

```json vars
{ "turno": 42, "msg": "Pase a la mesa 3" }
```

## ui: los controles del panel

`ui` no llega a la placa; solo pone la frase, las etiquetas y los atajos en la web. Escribe siempre `frase`: la plantilla dicha en una frase con sus datos entre llaves (el nombre de la variable o lista), p. ej. «Vamos en el turno {turno}.» `inputs` (≤32): `type` `number|text|bool|color|list`, con `min`, `max`, `step` u `options`. `presets` (≤16): `name` y `event` y/o `vars`. `buttons`: etiqueta por `btnN.short|long|down|up`. Lo que la pantalla recibe y manda se deduce de la plantilla.
