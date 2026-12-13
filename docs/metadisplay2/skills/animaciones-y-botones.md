# Animaciones controladas con botones

## Disparadores

`btn0.down` (al pulsar), `btn0.up`, `btn0.short` (se suelta antes de 700 ms) y `btn0.long` (a los 700 ms; entonces no hay `short`). La placa numera los botones desde 0. En `preview_display` no se pulsan botones: prueba el efecto cambiando `vars`.

## Rotar capas como un GIF: cycle (2.1)

`{ "cycle": ["f0","f1","f2"], "by": 1 }` rota el orden de esas capas: con `by: 1` la de arriba baja al fondo del grupo y aparece la anterior; `by: -1` al revés. Las capas no listadas no se mueven. Cada capa del grupo debe tapar a las demás (un fondo opaco).

```json plantilla
{ "id": "carrusel", "screen": { "rot": 90 },
  "layers": [
    { "id": "uno", "items": [ { "type": "rect", "x": 0, "y": 0, "w": "=$w", "h": "=$h", "fill": "#1E3A8A" }, { "type": "text", "x": 160, "y": 64, "text": "1", "size": 44, "align": "center" } ] },
    { "id": "dos", "items": [ { "type": "rect", "x": 0, "y": 0, "w": "=$w", "h": "=$h", "fill": "#3B0A45" }, { "type": "text", "x": 160, "y": 64, "text": "2", "size": 44, "align": "center" } ] },
    { "id": "tres", "items": [ { "type": "rect", "x": 0, "y": 0, "w": "=$w", "h": "=$h", "fill": "#0B3D2E" }, { "type": "text", "x": 160, "y": 64, "text": "3", "size": 44, "align": "center" } ] }
  ],
  "rules": [
    { "on": "btn0.short", "do": [ { "cycle": ["uno", "dos", "tres"] } ] },
    { "on": "btn0.long", "do": [ { "cycle": ["uno", "dos", "tres"], "by": -1 } ] }
  ],
  "ui": { "title": "Carrusel", "buttons": { "btn0.short": "Siguiente", "btn0.long": "Anterior" } } }
```

`front` y `back` llevan **una** capa encima o debajo de todas; repetirlos sobre la misma capa no cambia nada más. Para recorrer varias usa `cycle`.

## Fotogramas

Con un sprite: una capa por fotograma y `cycle`, o varios elementos con `show`. Con una imagen de tira: `"frame": "=f"` y la regla suma a `f`.

```json plantilla
{ "id": "latido", "screen": { "rot": 90 }, "vars": { "f": 0, "solo": false },
  "layers": [ { "id": "base", "items": [
    { "type": "sprite", "x": 128, "y": 62, "scale": 8, "show": "=f%2==0", "pal": { "#": "#FF4D6D" }, "rows": [ ".##..##.", "########", "########", ".######.", "..####..", "...##..." ] },
    { "type": "sprite", "x": 144, "y": 74, "scale": 4, "show": "=f%2==1", "pal": { "#": "#FF4D6D" }, "rows": [ ".##..##.", "########", "########", ".######.", "..####..", "...##..." ] }
  ] } ],
  "rules": [
    { "on": "every", "ms": 400, "if": "!solo", "do": [ { "inc": "f" } ] },
    { "on": "btn0.short", "do": [ { "toggle": "solo" } ] }
  ] }
```

## Líneas de tiempo

`timelines` escribe variables mientras corre. `play`, `pause`, `stop` y `seek` la controlan desde las reglas. Para movimientos sencillos basta una expresión con `loop(ms)`, `wave(ms)` o `tri(ms)`.

```json plantilla
{ "id": "paseo", "screen": { "rot": 90 }, "vars": { "bx": 0, "corre": true },
  "timelines": { "ida": { "dur": 2000, "loop": true, "tracks": [ { "var": "bx", "ease": "inout", "keys": [ [0, 10], [1000, 270], [2000, 10] ] } ] } },
  "layers": [ { "id": "base", "items": [ { "type": "circle", "x": "=bx+16", "y": 86, "r": 16, "fill": "#66F3BF" } ] } ],
  "rules": [
    { "on": "start", "do": [ { "play": "ida" } ] },
    { "on": "btn0.short", "do": [ { "if": "corre", "then": [ { "pause": "ida" } ], "else": [ { "play": "ida" } ] }, { "toggle": "corre" } ] }
  ] }
```
