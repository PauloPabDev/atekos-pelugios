# Capas, imágenes, transparencia y pixel-art

## Capas

Hasta 16, dibujadas de abajo arriba: primero la de menor `z` (si no hay `z`, su posición en el arreglo). Dentro de una capa, el último elemento queda encima. Cada capa admite `id`, `z`, `show`, `opacity` (0–1), `x`, `y`, `clip` (rect, circle, ellipse o poly, con números literales) e `items`. Agrupa por función (fondo, personaje, marcador): así puedes moverlas, ocultarlas, rotarlas con `cycle` y editarlas por separado con `edit_template`.

## Transparencia

- Color `#RRGGBBAA` (los dos últimos, el alfa) o `"none"`.
- `alpha` en un elemento y `opacity` en la capa (se multiplican).
- `"erase": true` en un elemento abre un hueco en **su** capa y deja ver las de abajo.

```json plantilla
{ "id": "transparencias", "screen": { "rot": 90, "bg": "#0B1020" },
  "layers": [
    { "id": "fondo", "items": [ { "type": "rect", "x": 0, "y": 0, "w": "=$w", "h": "=$h", "fill": "#1E3A8A" } ] },
    { "id": "velo", "opacity": 0.8, "items": [
      { "type": "rect", "x": 0, "y": 0, "w": "=$w", "h": "=$h", "fill": "#000000" },
      { "type": "circle", "x": 160, "y": 86, "r": 50, "fill": "#FFFFFF", "erase": true }
    ] },
    { "id": "brillo", "clip": { "type": "circle", "x": 160, "y": 86, "r": 50 }, "items": [
      { "type": "rect", "x": 110, "y": 36, "w": 100, "h": 40, "fill": "#FFFFFF40" },
      { "type": "text", "x": 160, "y": 80, "text": "ventana", "size": 16, "align": "center", "alpha": 0.9 }
    ] }
  ] }
```

## Pixel-art sin imágenes: sprite y pixels

`sprite`: `rows` son textos (hasta 64×64), cada carácter es un píxel, `pal` da el color de cada carácter y `.` o espacio son transparentes. `scale` (1–8) amplía sin suavizar. La paleta admite `=expr` para cambiar de color en vivo. `pixels`: puntos sueltos `pts` de un color.

Para dibujar en detalle: piensa en una rejilla pequeña (16×16), escribe todas las filas con la misma longitud, míralo con `preview_display` y corrige fila a fila con `edit_template` (`/layers/mascota/items/cuerpo/rows/3`).

```json plantilla
{ "id": "mascota", "screen": { "rot": 90, "bg": "#14213D" }, "vars": { "ojos": "#111111" },
  "layers": [ { "id": "mascota", "items": [
    { "type": "sprite", "id": "cuerpo", "x": 112, "y": 54, "scale": 8,
      "pal": { "#": "#FFD93D", "o": "=ojos", "b": "#C1121F" },
      "rows": [ "...######...", "..########..", ".##########.", ".##o####o##.", ".##########.", ".###bbbb###.", "..########..", "...######..." ] },
    { "type": "pixels", "color": "#FFFFFF", "pts": [ [20, 30], [290, 40], [40, 140], [270, 150] ] }
  ] } ] }
```

```json ops
[ { "op": "replace", "path": "/layers/mascota/items/cuerpo/rows/5", "value": ".##bbbbbb##." } ]
```

## Imágenes subidas

`upload_asset_v2 { deviceId, assetId, url | base64, w?, h?, fit?, frames? }` convierte un PNG o JPEG (la transparencia del PNG se conserva). `get_display_asset` enseña cómo quedó. Se usa con `{ "type": "image", "asset": "logo", "x": 0, "y": 0 }`, con `scale` (1–8), `frame` (fotograma) y `flip` (`x`, `y`, `xy`). Límites: 32 assets, 1 MB por pantalla y w·h·n ≤ 65 536 cada uno. Para fotogramas, sube una tira **vertical** con `frames`.

La plantilla solo se puede guardar si el asset ya está subido.
