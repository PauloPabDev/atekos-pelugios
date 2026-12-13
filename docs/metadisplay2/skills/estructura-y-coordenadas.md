# Estructura de una plantilla y coordenadas

## El lienzo

La placa va en una base, **en horizontal**: diseña con `"screen": { "rot": 90 }` (320×172) salvo que el usuario pida otra cosa. Sin `rot` es 172×320 en vertical; 270 es el otro horizontal. El origen (0,0) está arriba a la izquierda, x crece a la derecha e y hacia abajo. Las coordenadas son enteras y lo que sobra se recorta. `$w` y `$h` valen el ancho y el alto actuales: úsalos para centrar (`"x": "=$w/2"`).

## Las partes

| Campo | Qué es |
|---|---|
| `id` | obligatorio: minúsculas, números, `-` y `_` |
| `screen` | `{ rot?, bg?, fps? }` (fps 1–30) |
| `vars` | valores iniciales; toda variable que uses va aquí |
| `persist` | variables que la placa guarda (≤16): sobreviven a reinicios y a cambiar de plantilla (firmware 2.3). No las mandes desde el servidor salvo para cambiarlas a propósito: lo que mandes pisa lo guardado |
| `layers` | obligatorio: capas de abajo arriba, cada una con `items` |
| `timelines`, `rules` | animaciones y reacciones |
| `lists`, `defs`, `functions` | 2.1 (skill «logica») |
| `ui` | etiquetas y atajos para el panel; no llega a la placa |

No mandes `version` ni `rev`: los pone el servidor. No se admiten propiedades desconocidas.

## Elementos y dónde se anclan

- `rect`, `text`, `sprite`, `image`: `x,y` es la esquina superior izquierda (en `text`, con `align` `center` o `right`, `x` es el centro o el borde derecho).
- `circle`, `ellipse`, `arc`: `x,y` es el **centro**.
- `line`: `x1,y1,x2,y2`. `poly` y `pixels`: `pts`. `path`: `d` (M L H V Q C Z).
- La capa puede tener `x,y`: desplaza todos sus elementos.

## Expresiones y textos

Una propiedad numérica, de color o booleana puede ser `"=expresión"`. En `text` y en `path.d` se usan huecos `{expr}` sin `=`. Operadores: `! - * / % + < <= > >= == != && || ?:`. Textos entre comillas simples; `+` concatena si un lado es texto. Útiles: `min max clamp floor round abs lerp map sin cos wave tri loop fix pad group hsv mix pick`. Predefinidas: `$w $h $t $tick $i $hh $mm $ss $dow $day $mon $year $online $id $uid $b0`.

```json plantilla
{ "id": "apaisada", "screen": { "rot": 90, "bg": "#101820", "fps": 20 }, "vars": { "temp": 21.5, "meta": 25 },
  "layers": [
    { "id": "datos", "items": [
      { "type": "text", "x": "=$w/2", "y": 20, "text": "{pad($hh,2,'0')}:{pad($mm,2,'0')}", "font": "pixel", "size": 44, "align": "center" },
      { "type": "text", "x": "=$w/2", "y": 90, "text": "{fix(temp,1)} °C", "size": 32, "align": "center", "color": "=temp>meta?'#FF4D6D':'#66F3BF'" },
      { "type": "rect", "x": 20, "y": 150, "w": "=clamp(temp/meta,0,1)*($w-40)", "h": 10, "r": 5, "fill": "#66F3BF" }
    ] }
  ] }
```

Fuentes: `sans` (por defecto), `mono` y `pixel`. `w` recorta el texto; `wrap` + `lines` lo parte; `scroll` lo desplaza (px/s).

```json plantilla
{ "id": "aviso-largo", "screen": { "rot": 90 }, "vars": { "aviso": "Un mensaje largo que se reparte en varias líneas" },
  "layers": [ { "id": "base", "items": [
    { "type": "text", "x": 10, "y": 14, "w": 300, "wrap": true, "lines": 4, "gap": 2, "text": "{aviso}", "size": 24 },
    { "type": "text", "x": 10, "y": 146, "w": 300, "scroll": 40, "text": "desplazamiento: {aviso}", "size": 16, "color": "#94A3B8" }
  ] } ] }
```
