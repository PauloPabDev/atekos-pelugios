# Fuentes MDP2: formato y métricas (normativo para firmware y TypeScript)

Generado por `generate.py`. No editar a mano `manifest.json`, `fonts.bin.b64` ni `out/`.

```
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python generate.py [--preview]   # escribe las salidas
.venv/bin/python generate.py --check       # sale con 1 si el disco difiere
.venv/bin/python -m unittest test_fonts
```

La salida depende del FreeType incluido en Pillow: usar la versión fijada en `requirements.txt`.
`preview.png` no entra en `--check`.

## Datos

`manifest.json`:

- `families.{mono,sans,pixel}`: `bpp`, `availableSizes`, `sizes[]`; `pixel` además `scales` (1..6).
- Cada entrada de `sizes[]`: `size`, `bpp`, `ascent`, `descent`, `lineHeight`, `blobBase`, `blobLen`, `glyphs`.
- `glyphs["<codepoint decimal>"] = [advance, bearingX, bearingY, w, h, offset]` (px sin escalar).
  225 entradas: U+0020..U+00FF y U+20AC. Las claves ya incluyen la reserva: **cualquier cp sin entrada usa `"63"` (`?`)**.
- `pixel` tiene una sola entrada en `sizes[]` (la base, 11); 22..66 salen de escalarla.

`fonts.bin.b64`: base64 (una línea) de un único binario. El mapa de un glifo empieza en
`blobBase + offset`. Varios glifos pueden compartir `offset`. `w=h=0` = sin píxeles.

Empaquetado: filas de arriba abajo, **cada fila ocupa bytes enteros**, sin más cabeceras.

| bpp | bytes por fila | píxel `x` de la fila | alfa |
|---|---|---|---|
| 1 | `(w+7)>>3` | `(row[x>>3] >> (7-(x&7))) & 1` | 0 o 255 |
| 4 | `(w+1)>>1` | `x` par: `row[x>>1]>>4`; impar: `row[x>>1]&15` | valor·17 |

```ts
const blob = Uint8Array.from(atob(b64.trim()), c => c.charCodeAt(0)); // Node >= 16 y navegador
```

C++ (`out/`): `font_find`, `glyph`, `glyph_alpha`, `utf8_next`, `text_width` (ver `mdp2_fonts.h`).
`Glyph` ocupa 8 bytes; bitmaps y tablas son `const` (.rodata).

## Selección de tamaño

- `mono` y `sans`: el mayor de `availableSizes` `<= size`; si `size` es menor que el mínimo, el mínimo. `k = 1`.
- `pixel`: `k = clamp(floor(size / 11), 1, 6)`; se usa la base con escala `k`.

`k` multiplica **todo**: advance, bearings, w, h, ascent, lineHeight. Cada píxel del mapa se pinta como un bloque `k×k`.
`gap` y el hueco de `scroll` no se escalan.

## Colocar y dibujar una línea

`y` = borde superior de la caja de línea; línea base = `y + ascent·k`.

```
pen = left
para cada codepoint:
    g = glyphs[cp] o glyphs['?']
    píxel (col,row) del mapa -> bloque k×k en ( pen + (g.bearingX+col)·k ,  y + (ascent - g.bearingY + row)·k )
    pen += g.advance·k
```

`bearingY` es positivo hacia arriba: distancia de la línea base a la fila superior del mapa.
La cobertura (0..255) se combina con el alfa de elemento/capa como en A.3: `a = div255(cov·a_elem)`.

- **Ancho** `W` = suma de `advance·k`. Sin kerning. La tinta que sobresalga del avance no cuenta.
- **Alto** de `n` líneas = `n·lineHeight·k + (n-1)·gap`. Línea `i`: borde superior `y + i·(lineHeight·k + gap)`.
- `lineHeight = ascent + descent`, sin interlineado añadido. Todo glifo cabe verticalmente en su caja.

## Decisiones (para llevar al contrato)

1. **Tamaños:** `mono` 10/12/16/24, `sans` 12/16/24/32, `pixel` base 11. A 8 px DejaVu Sans Mono con
   hinting mono es ilegible (la `a`, la `ñ` y las tildes se rompen), por eso el mínimo de `mono` es 10.
2. **`size`** es el tamaño em en px pasado a FreeType; la caja de línea es mayor (`lineHeight` > `size`).
3. **`ascent`/`descent`** son los de la fuente, ampliados si algún glifo se sale.
4. **`pixel`** usa DejaVu Sans Mono **Bold** a 11 px (1 bpp): más legible y distinto de `mono`.
   Por debajo de 11 se usa k=1; por encima de 66, k=6.
5. **U+007F..U+009F** (controles, sin glifo en la fuente) se dibujan como `?`. **U+00A0** es igual que el espacio
   (y no es punto de corte en `wrap`). **U+00AD** se dibuja con el glifo que traiga la fuente.
6. **UTF-8 inválido** (byte suelto, sobrelargo, sustituto, truncado): se consume **un byte** y se dibuja un `?`.
7. **Alineación sin `w`:** `left = x`; `center`: `x - floor(W/2)`; `right`: `x - W`.
   **Con `w`:** `left = x`; `center`: `x + floor((w-W)/2)`; `right`: `x + w - W`.
   Si `W > w`, se alinea a la izquierda (`left = x`) sea cual sea `align`.
8. **Recorte:** solo si hay `w`, por píxel, a `[x, x+w)` (medio glifo puede verse). `w <= 0` no dibuja nada.
   Sin recorte vertical propio; el lienzo recorta siempre. Sin puntos suspensivos.
9. **Líneas:** `\n` separa líneas también sin `wrap`; `lines` (mínimo 1) limita el total. Cada línea se alinea por separado.
10. **`wrap`** (voraz, solo U+0020), por cada párrafo entre `\n`:

    ```
    line = nada
    para cada word en párrafo.split(' '):          # las palabras vacías cuentan
        cand = word si line es nada, si no line + ' ' + word
        si ancho(cand) <= w: line = cand; seguir
        si line no es nada:
            emitir(line); line = nada              # el espacio del corte se consume
            si word == '': seguir
        mientras ancho(word) > w y len(word) > 1:  # len en codepoints
            n = max(1, mayor n con ancho(word[:n]) <= w); emitir(word[:n]); word = word[n:]
        line = word
    si line no es nada: emitir(line)               # párrafo vacío = línea vacía
    ```

    `emitir` quita los espacios finales.
11. **`scroll`** (propuesta, el contrato no fija la fórmula): solo si `W > w`; el hueco es `2·size` con el `size`
    **pedido**; `off = floor(t·scroll) mod (W + 2·size)`; se dibuja en `x - off` y en `x - off + W + 2·size`,
    recortado a la caja. `t` es `$t` en segundos.
