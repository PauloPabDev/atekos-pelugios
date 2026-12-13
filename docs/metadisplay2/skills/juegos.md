# Construir un videojuego

Requiere firmware 2.1.

## La receta

1. **Estado** en `vars` (`estado` 0 = esperando, 1 = jugando, 2 = fin; posición, velocidad, puntos) y el récord en `persist`.
2. **Objetos repetidos** (tubos, enemigos, balas) en `lists`, dibujados con `repeat` y `$i`.
3. **Bucle del juego** con `{ "on": "frame" }`: corre una vez por fotograma (`screen.fps`). Gravedad, movimiento y colisiones van ahí.
4. **Colisiones** con `hit(ax,ay,aw,ah, bx,by,bw,bh)` o `dist(x1,y1,x2,y2)`, mejor en `defs`.
5. **Botón** en `btn0.down` (responde al instante).
6. **Funciones** para reiniciar y para actualizar cada objeto.
7. **Panel** con `ui`: un control para la dificultad y un preset que manda el evento de reinicio.

Mantén poca área pintada por fotograma y pocas acciones por tick: `errors` en `get_display_state` avisa si te pasas.

## Ejemplo completo: Flappy

```json plantilla
{
  "id": "flappy",
  "screen": { "bg": "#4EC0CA", "fps": 20 },
  "vars": { "estado": 0, "y": 150, "vy": 0, "puntos": 0, "record": 0, "vel": 3 },
  "persist": ["record"],
  "lists": { "tx": [200, 290, 380], "th": [80, 120, 60], "ok": [0, 0, 0] },
  "defs": {
    "hueco": "90",
    "choca": "hit(40,y,14,14, at('tx',p),0,26,at('th',p)) || hit(40,y,14,14, at('tx',p),at('th',p)+hueco,26,$h)"
  },
  "functions": {
    "reiniciar": [
      { "set": { "estado": 0, "y": 150, "vy": 0, "puntos": 0 } },
      { "for": "p", "from": 0, "to": 2, "do": [
        { "put": "tx", "i": "=p", "v": "=200+p*90" },
        { "put": "th", "i": "=p", "v": "=rand(30,170)" },
        { "put": "ok", "i": "=p", "v": 0 }
      ] }
    ],
    "tubo": [
      { "put": "tx", "i": "=p", "v": "=at('tx',p)-vel" },
      { "if": "at('tx',p) < -26", "then": [
        { "put": "tx", "i": "=p", "v": "=at('tx',p)+270" },
        { "put": "th", "i": "=p", "v": "=rand(30,170)" },
        { "put": "ok", "i": "=p", "v": 0 }
      ] },
      { "if": "!at('ok',p) && at('tx',p)+26 < 40", "then": [
        { "put": "ok", "i": "=p", "v": 1 },
        { "inc": "puntos" },
        { "set": { "record": "=max(record,puntos)" } }
      ] },
      { "set": { "estado": 2 }, "if": "choca" }
    ]
  },
  "layers": [
    { "id": "tubos", "items": [
      { "type": "rect", "repeat": 3, "x": "=at('tx',$i)", "y": 0, "w": 26, "h": "=at('th',$i)", "fill": "#73BF2E", "color": "#2F5E12" },
      { "type": "rect", "repeat": 3, "x": "=at('tx',$i)", "y": "=at('th',$i)+hueco", "w": 26, "h": "=$h-at('th',$i)-hueco", "fill": "#73BF2E", "color": "#2F5E12" },
      { "type": "rect", "x": 0, "y": "=$h-16", "w": "=$w", "h": 16, "fill": "#DED895" }
    ] },
    { "id": "pajaro", "x": 40, "y": "=y", "items": [
      { "type": "circle", "x": 7, "y": 7, "r": 7, "fill": "#F7D51D" },
      { "type": "circle", "x": 10, "y": 5, "r": 2, "fill": "#000000" },
      { "type": "rect", "x": 11, "y": 8, "w": 6, "h": 3, "fill": "#F75A1D" }
    ] },
    { "id": "marcador", "items": [
      { "type": "text", "x": 86, "y": 16, "text": "{puntos}", "font": "pixel", "size": 33, "align": "center" },
      { "type": "text", "x": 86, "y": 110, "text": "Pulsa para volar", "size": 16, "align": "center", "show": "=estado==0" },
      { "type": "text", "x": 86, "y": 110, "text": "Fin · récord {record}", "size": 16, "align": "center", "show": "=estado==2" }
    ] }
  ],
  "rules": [
    { "on": "btn0.down", "do": [
      { "if": "estado == 2", "then": [{ "call": "reiniciar" }], "else": [{ "set": { "estado": 1, "vy": -7 } }] }
    ] },
    { "on": "event", "name": "reiniciar", "do": [{ "call": "reiniciar" }] },
    { "on": "frame", "if": "estado == 1", "do": [
      { "set": { "vy": "=min(vy+1,8)" } },
      { "set": { "y": "=max(y+vy,0)" } },
      { "for": "p", "from": 0, "to": 2, "do": [{ "call": "tubo" }] },
      { "set": { "estado": 2 }, "if": "y > $h-30" }
    ] }
  ],
  "ui": {
    "title": "Flappy",
    "inputs": { "vel": { "label": "Velocidad", "type": "number", "min": 1, "max": 8, "step": 1 } },
    "presets": [
      { "name": "Reiniciar", "event": "reiniciar" },
      { "name": "Fácil", "vars": { "vel": 2 } },
      { "name": "Difícil", "vars": { "vel": 6 } }
    ],
    "buttons": { "btn0.down": "Saltar / reintentar" }
  }
}
```

Prueba estados en `preview_display` con `vars`:

```json vars
{ "estado": 1, "y": 120, "puntos": 4, "tx": [100, 190, 280], "th": [60, 110, 90] }
```

## Variaciones

Cambia la dificultad sin tocar la lógica (`set_vars { "vel": 5 }`) o edita una parte con `edit_template`:

```json ops
[
  { "op": "replace", "path": "/defs/hueco", "value": "110" },
  { "op": "replace", "path": "/layers/pajaro/items/0/fill", "value": "#FF4D6D" },
  { "op": "add", "path": "/layers/pajaro/items/-", "value": { "type": "rect", "x": 1, "y": 8, "w": 6, "h": 3, "fill": "#FFFFFF" } }
]
```
