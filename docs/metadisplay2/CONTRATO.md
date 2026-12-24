# MetaDisplay Protocol 2 (MDP2)

**Versión del contrato:** 2.4.0 (añadidos en §18, §19 y §20) · **Estado:** candidato a implementar · **Sustituye a:** 1.x (queda como histórico, §17)

Contrato para pantallas pequeñas (referencia: ESP32-C6 + LCD 172×320). Un humano, un script o una IA describen **qué se ve** y **cómo reacciona**; la pantalla lo ejecuta sola, en local, y el servidor solo le manda datos y eventos.

> **debe** = obligatorio · **debería** = recomendado · **puede** = opcional.
> Dos implementaciones (el firmware y el renderizador de referencia en TypeScript) **deben** dar el mismo resultado. `conformance/` lo comprueba. Las reglas exactas están en el **Apéndice A**.

## 1. Idea en 30 segundos

```text
 PLANTILLA (pesada, 1 vez, se guarda en la pantalla)   capas · elementos · reglas · animaciones
 ASSETS    (pesados, 1 vez, se guardan)                 imágenes con transparencia
 VARS      (ligeras, tiempo real)                       {"ventas": 42}   ← lo único que viaja de continuo
 EVENTOS   (pantalla → servidor)                        un botón, un temporizador, una condición
```

- Los elementos leen **variables** mediante **expresiones** (`"=ventas*2"`). Al llegar `{"ventas":43}` solo se recalcula y repinta lo que depende de `ventas`.
- La pantalla corre **reglas** locales (`si pasa X, haz Y`), **temporizadores** y **líneas de tiempo**. No necesita al servidor para moverse.
- No hay código arbitrario: datos, expresiones y (2.1, §18) control de flujo **acotado**, con **topes de coste** (§13). Una plantilla no puede colgar la pantalla.

## 2. Pantalla y coordenadas

- Lienzo nativo **portrait** `w=172, h=320`. `screen.rot` ∈ `0|90|180|270` lo gira en sentido horario; con 90 y 270 es 320×172. Se cambia en cualquier momento con la acción `rotate`. `"auto"` está reservado (sin sensor equivale a 0).
- Origen **(0,0) = esquina superior izquierda de la imagen tal y como se ve**. `x` crece a la derecha, `y` hacia abajo. Todo usa ese sistema.
- `$w` y `$h` (tamaño actual del lienzo) permiten que un diseño se adapte al girar.
- **Todo valor geométrico es entero**: `n = floor(v + 0.5)`, con NaN → 0 y limitado a [-4096, 4095]. Los radios y grosores se limitan a [0, 4096].
- **Regla del píxel:** un píxel pertenece a una forma si el **centro** del píxel `(px+½, py+½)` está dentro de ella. Un rectángulo `x,y,w,h` cubre `[x,x+w)×[y,y+h)`. El centro de un círculo es la esquina entre píxeles.
- Lo que cae fuera del lienzo se recorta (**antes** de rasterizar); nunca es un error.
- Color y mezcla: Apéndice A.3.

## 3. Plantilla

```json
{ "id": "ventas",
  "screen": { "rot": 0, "bg": "#000000", "fps": 20 },
  "vars": { "ventas": 0, "msg": "" },
  "persist": ["ventas"],
  "layers": [ ... ], "timelines": { ... }, "rules": [ ... ] }
```

| Campo | Obligatorio | Qué es |
|---|---|---|
| `id` | sí | `^[a-z0-9][a-z0-9_-]{0,39}$`. |
| `screen.rot` / `bg` | no (0 / `#000000`) | Orientación y fondo. |
| `screen.fps` | no (20) | **Máximo** de ticks por segundo (1–30). La pantalla puede ir más lenta (`hello.display.fps`). Si la plantilla no depende del tiempo (§15), la pantalla solo repinta al cambiar algo. |
| `vars` | no | Variables con su valor **inicial**. Es la única forma de que existan valores de reserva. |
| `persist` | no | Nombres (≤16) de variables que se guardan en flash y sobreviven a un reinicio (§10.5). Las demás empiezan en su valor inicial. |
| `layers` | sí | De abajo arriba (§4). |
| `timelines`, `rules` | no | §9. |

El servidor calcula `rev` (**16 hex** = SHA-256 del JSON canónico: claves ordenadas, sin espacios) y lo manda con la plantilla. La pantalla cachea por `id + rev`. **Los agentes nunca gestionan versiones.**

Todos los identificadores (`id` de capa, asset, línea de tiempo, `after`) cumplen `^[a-z0-9][a-z0-9_-]{0,23}$`; el nombre de un evento, hasta 32 caracteres. El firmware **nunca** los usa como ruta de fichero.

## 4. Capas

Una capa es un grupo de elementos con su propio orden, visibilidad, opacidad y recorte. Se componen de abajo arriba.

```json
{ "id": "cara", "z": 5, "show": "=ventas>10", "opacity": 0.8, "x": "=bx", "y": 20,
  "clip": { "type": "circle", "x": 40, "y": 40, "r": 30 },
  "items": [ ... ] }
```

| Campo | Defecto | Qué hace |
|---|---|---|
| `id` | — (obligatorio) | Único. |
| `z` | índice en el arreglo | Orden; mayor = más arriba. Puede ser expresión. Empate → gana la que va más tarde en el arreglo. |
| `show` | `true` | Booleano o expresión. |
| `opacity` | `1` | 0–1. Mezcla la capa entera con lo de debajo. |
| `x`, `y` | `0` | Desplaza **toda** la capa; las coordenadas de sus elementos son relativas. |
| `clip` | — | **Una** forma en coordenadas de la capa (se mueve con `x,y`): `{"type":"rect","x","y","w","h","r"?}`, `circle {x,y,r}`, `ellipse {x,y,rx,ry}` o `poly {pts}`. Solo literales. Solo se ve lo de dentro. |
| `items` | sí | Elementos; el último queda encima. |

Todas las propiedades de capa, salvo `id`, `clip` e `items`, admiten expresión.

**Transparencia y huecos.** Lo que una capa no pinta es transparente: deja ver las capas de debajo y el fondo. Un elemento con `"erase": true` **borra** lo ya dibujado en *su propia capa* bajo su forma (hueco). Solo afecta a los elementos anteriores de esa capa; no pinta color.

**Reordenar en vivo** (§9.2): `front`/`back` suben o bajan una capa; `z` le fija un valor. Un valor fijado por acción sustituye a la expresión `z` hasta que se ponga `null` o se cargue otra plantilla.

## 5. Elementos

Cada elemento es `{ "type": ..., ...props }`. Toda propiedad numérica, de color o booleana **puede ser un literal o una expresión** (`"=…"`, §8). `pts` y `rows` solo admiten literales.

**Comunes:** `show` (bool, `true`), `alpha` (0–1, `1`), `erase` (bool), `id` (solo para mensajes de error), `repeat` (entero **literal** 1–64: repite el elemento; `$i` vale 0,1,2…; no se anida).

**Color:** `#RGB`, `#RRGGBB`, `#RRGGBBAA` o `"none"`. Una expresión puede devolver uno (`rgb()`, `hsv()`, `mix()` o una variable). Un color inválido se trata como `#000000`.

| `type` | Props | Dibuja |
|---|---|---|
| `pixels` | `pts` `[[x,y],…]` (1–256), `color` | Píxeles sueltos. |
| `sprite` | `x,y`, `rows` `["..##.", …]`, `pal` `{"#":"#fff"}`, `scale` (1–8) | Pixel-art en texto: cada carácter es un píxel; los que no están en `pal`, `.` y espacio son transparentes. ≤64×64. |
| `line` | `x1,y1,x2,y2`, `color`, `lw`, `cap`, `dash` | Línea. `dash:[on,off]` la hace discontinua (medido en píxeles del eje mayor). |
| `rect` | `x,y,w,h`, `r`, `fill`, `color`, `lw` | Rectángulo (esquinas redondeadas con `r`). |
| `circle` | `x,y` (centro), `r`, `fill`, `color`, `lw` | Círculo. |
| `ellipse` | `x,y` (centro), `rx,ry`, `fill`, `color`, `lw` | Elipse. |
| `arc` | `x,y` (centro), `r` **o** `rx,ry`, `start`, `end`, `ccw`, `fill`, `chord`, `color`, `lw`, `cap` | Arco (semicírculos, anillos de progreso). |
| `poly` | `pts` (2–64), `closed` (`true`), `fill`, `color`, `lw` | Polígono o polilínea. |
| `path` | `d`, `fill`, `color`, `lw` | Trazo SVG (§5.1). |
| `text` | §6 | Texto. |
| `image` | `asset`, `x,y` (esquina superior izquierda), `scale` (1–8), `frame`, `flip` | Imagen con transparencia (§7). |

**Relleno y contorno de formas cerradas** (`rect`, `circle`, `ellipse`, `arc`, `poly`, `path`): `fill` pinta el interior si existe. `color` pinta el contorno si existe **o** si no hay `fill` (entonces `#FFFFFF`). `lw` = grosor del contorno, defecto 1; máximo 32 (8 en `poly` y `path`).
- En `rect`, `circle`, `ellipse` y `arc` el contorno va **hacia dentro** de la forma (como un borde CSS: el elemento nunca se sale de su caja). En `line`, `poly` y `path` el trazo está **centrado** en el eje, con uniones y puntas redondas en `poly`/`path`.
- `line` y `arc` abiertos: `cap` = `"butt"` (defecto) o `"round"` (en `arc`, aproximado).
- `arc`: ángulos en **grados enteros** (se redondean); 0° = las 3 en punto; crecen en **sentido horario** (90° = abajo). Barre de `start` a `end` en horario (antihorario con `ccw`); un barrido ≥360° es círculo completo; 0° no dibuja. Con `fill` rellena la cuña hasta el centro (`chord:true`: hasta la cuerda). Semicírculo superior: `start:180, end:360`.

Ejemplo, anillo de progreso: `{"type":"arc","x":86,"y":86,"r":60,"start":-90,"end":"=-90+ventas*3.6","lw":10,"color":"#66F3BF"}`.

### 5.1 `path`

`d` es un texto con comandos **absolutos** (mayúscula) o **relativos** (minúscula): `M x y`, `L x y`, `H x`, `V y`, `Q cx cy x y`, `C c1x c1y c2x c2y x y`, `Z`; varios subtrazados con varias `M`. Como `text`, `d` admite huecos `{expr}`. Máx. 64 comandos y 2048 bytes, **contados tras sustituir** (las repeticiones implícitas, `L 1 1 2 2`, cuentan; `A`, `S`, `T` no existen). Los números se redondean a entero antes de acumular los relativos; las curvas se aplanan en 24 tramos (A.2).

## 6. Texto y fuentes

```json
{ "type":"text", "x":86, "y":40, "text":"Ventas: {group(ventas,'.')}", "font":"sans", "size":20,
  "color":"#fff", "align":"center", "w":160, "wrap":true, "lines":3 }
```

| Prop | Defecto | Qué hace |
|---|---|---|
| `text` | `""` | Solo **huecos** `{expr}` (§8.4), nunca `=`. `{{`/`}}` son llaves literales; `\n` es salto de línea. Máx. 200 bytes tras sustituir. |
| `font` | `sans` | `mono` (monoespaciada), `sans` (proporcional legible) o `pixel` (bitmap retro, escala entera). |
| `size` | `14` | Altura nominal en px. Se usa el **mayor tamaño disponible ≤ pedido**; si es menor que el mínimo, el mínimo. `pixel` escala por múltiplos enteros. Tamaños: `mono` 10, 12, 16, 24 · `sans` 12, 16, 24, 32 · `pixel` 11 × (1…6). |
| `color` | `#FFFFFF` | Color. |
| `align` | `left` | `left`: `x` es el borde izquierdo; `center`: `x` es el centro; `right`: `x` es el borde derecho. Con `w`, `x` es el borde izquierdo de la caja y se alinea dentro de ella. |
| `w` | — | Ancho de caja; recorta lo que no cabe. |
| `wrap` | `false` | Con `w`: parte por palabras (solo en el espacio U+0020, voraz); una palabra más ancha que `w` se corta por caracteres. |
| `lines` | `1` | Máximo de líneas. Lo que sobra se descarta. |
| `gap` | `0` | Píxeles extra entre líneas. |
| `scroll` | — | Con `w`, sin `wrap`: px/s de desplazamiento **hacia la izquierda** si el texto no cabe; al salir reentra tras un hueco de `2·size` px. La fase es `$t`. |

`y` es el **borde superior** de la caja de línea. Avance de glifo entero, sin kerning. Métricas, alineación, recorte, `wrap` y `scroll` exactos: [`fonts/FORMAT.md`](fonts/FORMAT.md) y `fonts/manifest.json`, que son **normativos**. Caracteres: ASCII + Latin-1 (á é í ó ú ñ ü ¿ ¡ ° …) + `€`; cualquier otro se dibuja como `?`. UTF-8.

## 7. Imágenes (assets)

Un **asset** se sube **una vez** y se referencia por id. Cambiar una variable o la plantilla no lo reenvía.

- **Subida:** el servidor acepta **PNG (con alfa) y JPEG**, y los convierte (§10.4). La pantalla nunca decodifica PNG. GIF queda reservado.
- **Transparencia:** lo transparente no se pinta; el alfa parcial se mezcla.
- **Fotogramas:** un asset puede ser una tira vertical de `n` fotogramas iguales (≤64). `image.frame` elige uno (`0…n-1`, se envuelve; admite expresión).
- `scale` agranda por múltiplos enteros (vecino más cercano). `flip`: `"x"`, `"y"` o `"xy"`.
- Un asset inexistente no dibuja nada y suma 1 a `errors`; el servidor lo rechaza antes (`unknown_asset`).

| `fmt` | Píxel | Transparencia | Para qué |
|---|---|---|---|
| `idx` | 1 byte = índice de paleta (≤256 entradas `[RGB565 alto, bajo, alfa]`) | alfa por entrada (0–255) | Iconos, personajes, logos. |
| `rgb` | 2 bytes RGB565 big-endian | color clave opcional `key` (4 hex): no se pinta | Fotos y recortes (alfa de 1 bit). |

`data` = base64 de: *(solo `idx`)* `[n_paleta-1][paleta…]` + píxeles. `z:"rle"` comprime los píxeles en tiradas `[n-1][píxel]` (1–256 iguales seguidos, pueden cruzar filas); `z:"none"` va en bruto. Deben salir **exactamente** `w·h·n` píxeles; índice ≥ tamaño de paleta = transparente. `hash` = A.7.

Límites: `w·h·n ≤ 65 536` (se comprueba **antes** de reservar memoria), `w,h ≤ 320`, 32 assets, 1 MB **en total**.

## 8. Expresiones

Una propiedad es una **expresión** si es un texto que empieza por `=`. (Un literal que empiece por `=` se escribe `==…`.) En los campos que **solo** admiten una condición (`if`, `cond`) el `=` es opcional. `text` y `d` **no** son expresiones: solo admiten huecos (§8.4).

### 8.1 Valores

Cuatro tipos: **número** (doble IEEE), **texto**, **booleano**, **nulo**. Una variable inexistente es nulo. Las expresiones **nunca fallan** ni producen NaN/Infinito (→ 0): un error de ejecución da `null`/`0` y suma 1 a `errors`. Todo texto intermedio se **trunca a 200 bytes** (en frontera UTF-8).

- **Número:** nulo → 0; `true` → 1; texto numérico (`^-?\d+(\.\d+)?$`) → su valor; otro texto → 0. División o módulo por cero → 0.
- **Texto:** nulo → `""`; número → A.5; `true`/`false`.
- **Falso:** `false`, `0`, nulo, `""`, `"0"`, `"false"`. Todo lo demás es verdadero.

### 8.2 Sintaxis

Números (`12`, `0.5`), textos entre comillas simples (`'hola'`, sin escapes), `true`, `false`, `null`, variables (`ventas`), predefinidas (`$w`), llamadas `f(a,b)`, paréntesis y operadores. Precedencia, de mayor a menor (los binarios asocian por la **izquierda**, `?:` por la derecha):

```text
! -(unario)      * / %      + -      < <= > >=      == !=      &&      ||      ?:
```

- `+` concatena si algún lado es texto; si no, suma. `%` = resto con el signo del dividendo.
- `== !=`: si ambos lados son **legibles como número** (número, booleano o texto numérico) se comparan como números; si no, como texto; nulo solo es igual a nulo.
- `< <= > >=`: numérico si ambos lados son legibles como número; si alguno es nulo → falso; si no, por bytes UTF-8.
- `&&`, `||`, `!` devuelven booleano; `a ? b : c` evalúa solo la rama elegida.
- Variables: `[a-z_][a-z0-9_]{0,31}`. Una expresión: ≤200 caracteres, ≤128 nodos (literales, variables, operadores y llamadas), profundidad ≤32 (la raíz es 1).

### 8.3 Predefinidas y funciones

**Predefinidas** (solo lectura): `$w $h` · `$t` (ms enteros desde que cargó la plantilla) · `$tick` · `$i` (índice de `repeat`; 0 fuera) · `$now` (segundos Unix UTC) · `$hh $mm $ss $dow` (0=domingo) `$day $mon $year` (hora local según `cmd tz`; 0 si la hora no es válida) · `$online` · `$b0…$b15` (botón pulsado) · `$brightness` (2.4, §20.2: brillo actual 0–100).

| Grupo | Funciones (fórmulas exactas en A.4) |
|---|---|
| Número | `abs min max` (2–8 args) `clamp(x,lo,hi) floor ceil round int sign sqrt pow(a,b) sin(grados) cos(grados) lerp(a,b,t) map(x,a1,b1,a2,b2)` |
| Tiempo | `loop(ms)` rampa 0→1 · `tri(ms)` 0→1→0 · `wave(ms)` ola suave 0→1→0 · `ease(t,'in'\|'out'\|'inout')` · `tl('nombre')` ms de una línea de tiempo · `playing('nombre')` |
| Texto | `str num len sub(s,ini,n) upper lower pad(x,ancho,'0') fix(n,decimales) group(n,'.')` |
| Color | `rgb(r,g,b)` · `hsv(h,s,v)` · `mix(c1,c2,t)` → `#rrggbb` |
| Otras | `var('nombre')` · `pick(i,a,b,…)` (hasta 12 opciones, base 0) · `rnd(n)` (no determinista) |

`var()` hace que el elemento dependa de **todas** las variables.

### 8.4 Texto con huecos

En `text` y en `d`: `"Hola {nombre}, tienes {n} mensajes"`. Cada `{…}` es una expresión sin `=`. Dentro de un hueco un texto termina en la siguiente `'`, y una `}` dentro de comillas no cierra el hueco. Un hueco que no se puede evaluar queda vacío.

## 9. Reglas, acciones, animación

### 9.1 Reglas

```json
{ "on": "btn0.short", "if": "modo == 1", "do": [ { "toggle": "alerta" }, { "send": "ping" } ] }
```

`on` (disparador), `do` (acciones, ≤16) e `if` opcional (guarda evaluada al disparar). Los demás campos del disparador (`ms`, `var`, `cond`, `name`) van al mismo nivel que `on`.

| `on` | Cuándo |
|---|---|
| `start` | La plantilla acaba de cargarse. |
| `connect` / `disconnect` | Cambia la conexión con el servidor. |
| `btn0.short` · `btn0.long` · `btn0.down` · `btn0.up` (0–15) | `short`: se suelta antes de 700 ms. `long`: se dispara una vez al cumplir 700 ms y, al soltar, **no** dispara `short`. `down`/`up` son los flancos crudos. |
| `every` + `ms` (50–86 400 000) | Periódica. Como mucho una vez por tick: no se acumulan retrasos. |
| `change` + `var` | Cambió el valor de la variable. |
| `when` + `cond` | `cond` pasa de falsa a verdadera (flanco). La primera evaluación tras cargar no dispara. |
| `event` + `name` | Llegó un evento del servidor con ese nombre. |
| `tap` | **Reservado** (tacto): se acepta y no dispara. |

### 9.2 Acciones

Cada acción es un objeto con un verbo; todas admiten `"if": expr`. Se ejecutan **en orden** y cada una ve los cambios de las anteriores. Los valores (`to`, `by`, `ms`…) admiten `=expr`.

| Acción | Efecto |
|---|---|
| `{"set":{"a":expr,"b":5}}` | Asigna (crea si no existe; la nº 129 se ignora y suma a `errors`). En orden. |
| `{"inc":"n","by":1}` · `{"toggle":"flag"}` | Suma (`by` defecto 1) · invierte (un número alterna 0↔1). |
| `{"front":"capa"}` · `{"back":"capa"}` | Encima de todas / debajo de todas. |
| `{"z":"capa","to":expr}` | Fija el orden; `null` restaura el `z` original. |
| `{"play":"tl"}` · `{"pause":"tl"}` · `{"stop":"tl"}` · `{"seek":"tl","to":ms}` | `play` reanuda (si ya terminó y no hace `loop`, reinicia desde 0). `stop` = pausa y vuelve a 0 **sin** reescribir variables. |
| `{"send":"nombre","data":{"k":expr}}` | Manda un **evento** al servidor (§10). |
| `{"after":3000,"id":"x","do":[…]}` | Ejecuta `do` tras N ms (≤86 400 000). Sus expresiones se evalúan **al dispararse**. Mismo `id` **sustituye** al pendiente; con 8 pendientes el nuevo se descarta. No se anida. |
| `{"cancel":"x"}` | Cancela un `after`. |
| `{"brightness":40}` · `{"rotate":90}` | Brillo 0–100 (el firmware lo limita a **50 %**, `limits.brightness`; §20.2) · gira la pantalla. |
| `{"alert":"temp_alta","level":"warn","msg":"…"}` | 2.4 (§20.1): manda una **alerta** al servidor. Cuenta como acción. |

Cambiar una variable puede disparar `change`/`when`: tras las reglas del tick se reevalúan hasta **4 pasadas**; lo pendiente espera al siguiente tick. Una regla no llama a otra.

### 9.3 Líneas de tiempo

```json
"timelines": { "paseo": { "dur": 60000, "loop": true, "play": true,
  "tracks": [ { "var": "bx", "ease": "inout", "keys": [[0,-40],[30000,200],[60000,-40]] },
              { "var": "pedal", "keys": [[0,0],[500,360]], "loop": true } ] } }
```

- Una línea de tiempo escribe **variables** en cada tick mientras corre; los elementos las leen.
- `dur` (1–86 400 000) y `tracks` son obligatorios. `keys`: pares `[ms, valor]` con `ms` **estrictamente creciente** dentro de `[0,dur]`. Entre dos claves interpola (`linear`, `in`, `out`, `inout`; defecto `linear`) si ambas son números; si no mantiene el valor anterior. `loop` (línea) repite al llegar a `dur`; sin él se queda en el último valor. Una pista con `loop` repite dentro de la línea. `play:true` (defecto `false`) arranca al cargar.
- Mientras corre, su valor manda sobre el que mande el servidor.
- Las líneas de tiempo y los `after` **no se persisten**. Para movimientos simples basta una expresión: `"x":"=loop(2000)*100"`.

## 10. Mensajes (WSS)

JSON UTF-8 en tramas de texto de **≤8192 bytes** (lo grande viaja en `frag`, §10.6). Todo mensaje es un objeto con `type`. Un `type` desconocido se **ignora**; un JSON inválido cierra la conexión.

### 10.1 Conexión

- `wss://DOMINIO/ws/device`, cabecera `Authorization: Bearer <token>` (nunca en la URL), TLS validado, NTP antes de conectar, como 1.x. **Una sola conexión activa por pantalla**: un `hello` nuevo cierra la anterior.
- Reconexión con espera creciente (2 s → 60 s con *jitter*); `ping` cada 20 s. Sin conexión, la pantalla **sigue funcionando** (`$online=false`).

### 10.2 Secuencia

```text
 pantalla                                         servidor
    │── hello {protocol 2, boot, display, caps, limits, have} ──▶│
    │◀── template {rev, template} ──────────────────│  solo si have.tpl ≠ la activa
    │── ack {of:template, rev, ok} ───────────────▶│
    │◀── asset {…} (los que falten) ────────────────│  solo los que la plantilla usa
    │── ack {of:asset, id, ok} ───────────────────▶│
    │◀── vars {mode:replace, v:{…}} ────────────────│  siempre, al final
    │◀── vars {mode:set, v:{ventas:43}} ────────────│  en tiempo real
    │── event {id, name, data} ───────────────────▶│  botón / regla `send`
    │◀── ack {of:event, id} ────────────────────────│
```

El servidor **no** manda `vars` hasta recibir el `ack` de la plantilla. Si falla el `ack` de un asset, continúa y avisa al dueño.

### 10.3 Catálogo

**Pantalla → servidor**

| `type` | Campos | Cuándo |
|---|---|---|
| `hello` | `protocol:2`, `deviceId` (`md-`+12 hex), `boot` (entero aleatorio de 32 bits por arranque), `fw`, `display` `{w,h,rot,fps,buttons,touch}`, `caps` `{items:[tipos], fonts:[…], fmts:[…]}`, `limits` `{tpl,msg,assets,vars,nodes,keys,brightness?}`, `have` `{tpl:{id,rev}\|null, assets:{id:hash}}`, `board?`, `mem?` `{heap,block,fs,arena,state}` (2.2, §19) | Primer mensaje de cada conexión. |
| `ack` | `of` (`template`\|`asset`), `ok`, `rev?`, `id?`, `reason?` (un código de §14) | Tras cargar o rechazar. |
| `event` | `id` (entero que **solo crece** durante el arranque), `name`, `data` (escalares, ≤16 claves), `uptime` | Regla `send`. Se reintenta cada 5 s hasta su `ack` (cola de 16; se descarta la más antigua). |
| `need` | `what:"asset"\|"template"`, `id?` | La pantalla detecta un fichero corrupto o ausente. |
| `alert` | `id` (el mismo contador que `event`), `code`, `level` (`info\|warn\|error`), `msg`, `data?` | 2.4 (§20.1): alerta de sistema o acción `alert`. Mismo reintento y `ack {of:"alert"}` que `event`. |
| `info` | campos de `hello` + `heap`, `uptime`, `errors`, `fps`, `rssi` | Respuesta a `cmd info`. |

**Servidor → pantalla**

| `type` | Campos | Efecto |
|---|---|---|
| `template` | `rev`, `template` | Sustituye la plantilla activa. Qué pasa con variables, `persist` y assets: §10.5 (2.4). |
| `asset` | `id`, `hash`, `w`, `h`, `n`, `fmt`, `z`, `key?`, `data` | Guarda/sustituye un asset. |
| `vars` | `mode`: `set` (mezcla) o `replace`, `v` `{nombre: valor}` | Valores escalares (texto ≤200 B). `null` devuelve la variable a su valor inicial. `replace`: las variables que **el servidor había enviado** y ya no vienen vuelven a su valor inicial; las locales (nunca enviadas por el servidor) no se tocan. |
| `event` | `name`, `v?` (vars a aplicar **antes**) | Dispara las reglas `on:event`. |
| `cmd` | `op`: `brightness` `{percent}` · `info` · `reboot` · `clear` · `tz` `{offset}` (segundos; se guarda) · `rotate` `{rot}` · `press` `{btn,kind}` y `reset` `{mode}` (2.4, §20.4; solo con `caps.ext ≥ 2`) | Administración. |
| `ack` | `of:"event"\|"alert"`, `id` | Confirma un evento o una alerta. |

Reservados (sin implementar): `ota.install`, `trust.stage`, `trust.activate`.

### 10.4 Del PNG al `asset` (servidor)

1. Decodificar a RGBA (≤2048×2048). 2. Si hay ≤256 colores RGBA distintos → `idx`; si no → `rgb` con `key` (alfa<128 = transparente), reduciendo el tamaño si supera los límites. 3. RLE solo si ocupa menos. 4. Calcular `hash`. El PNG original **no** viaja a la pantalla.

### 10.5 Mantenimiento

- La pantalla **debe** rechazar con `ack ok:false` (conservando la plantilla anterior) lo que no pueda cumplir, con `reason` ∈ códigos de §14: `limit`, `bad_value`, `unsupported_by_device`, `budget_exceeded`, `asset_mismatch`, `frag_invalid`, `storage_failed`.
- Los `vars` que lleguen antes que la plantilla se guardan y se aplican al cargarla.
- **Variables, `persist` y assets al cambiar de plantilla (2.4).** Solo las variables de `persist` se guardan en flash (nunca las que escribe una línea de tiempo), **de la plantilla activa**: la pantalla ya no guarda las de otras.
  - **Mismo `id` (otro `rev`):** las variables que siguen declaradas (en `vars` o `lists`) conservan su valor; las no declaradas **desaparecen**; las nuevas toman su valor inicial.
  - **Otro `id`:** **todas** las variables vuelven a su valor inicial, se **borran del flash** las `persist` de la plantilla anterior (y de cualquier otra) y no queda nada local de ella. No hay herencia de `persist` por nombre. Sobreviven solo las constantes de la pantalla (§18.8), el brillo base y la zona horaria.
  - **Cuándo se guarda:** si cambió, enseguida, con **al menos 10 s** entre escrituras (desgaste de la flash). Además, sin esperar, antes de un reinicio pedido (`cmd reboot`, consola, portal). Un corte de corriente puede perder los últimos 10 s.
  - **Restauración:** en **cada** carga de la **misma** plantilla (arranque o mensaje `template` con el mismo `id`), por nombre, si la variable sigue declarada en `persist` y el tipo del valor guardado es el de su valor inicial (un inicial `null` admite cualquiera).
  - Un valor restaurado cuenta como **local**: un `vars replace` que no lo traiga no lo toca; si lo trae, manda el servidor. Por eso el servidor **no debería** enviar variables de `persist` que la pantalla lleva sola (un récord), salvo para cambiarlas a propósito.
  - `cmd clear` borra la plantilla y **todas** las variables guardadas.
  - **Assets:** tras el `ack` de la plantilla nueva, la pantalla **borra de su flash todo asset que la plantilla ya no referencia** (y los índices `/a/<n>.mda` huérfanos). Los que falten los pide el flujo normal (`have.assets`). Un asset de la plantilla nueva que solo difiere en el `hash` se sobrescribe, no se duplica. La **fuente de verdad** de los assets es el servidor; la pantalla guarda una **copia** (≤ 1 MB) solo de los que usa la plantilla activa.
  - **Servidor:** al guardar una plantilla poda sus valores a los nombres declarados (`vars`, `lists`; `pruneValues` en `@atekos/shared/v2`) y publica `vars replace`. Los assets del servidor no se borran solos.
- **Dedupe de eventos:** el servidor guarda por pantalla `(boot, último id)`; un `id` ≤ último con el mismo `boot` es un reintento (se re-confirma sin reprocesar); un `boot` distinto abre una época nueva.
- El servidor **debería** comprobar `caps` y `limits` antes de enviar y devolver al autor un error legible.

### 10.6 Fragmentos

Un mensaje de más de 8192 bytes viaja como `frag` seguidos: `{type:"frag", id, seq, count, bytes, data}` (`data` = base64 de ≤6000 bytes). La pantalla acepta **un reensamblado a la vez**, con `seq` estrictamente secuencial, `bytes ≤ limits.msg`, `(count−1)·6000 < bytes ≤ count·6000` y un máximo de **10 s** entre trozos; si no, descarta y responde `ack ok:false reason:"frag_invalid"`. Lo reensamblado se procesa como si hubiera llegado entero.

## 11. Entrada

- **Botones:** índice lógico 0–15 (0 = BOOT); el firmware sabe qué GPIO es cada uno y lo declara en `display.buttons`. Antirrebote ≥30 ms.
- **Tacto:** reservado: `{"on":"tap","in":{x,y,w,h}}` con las coordenadas del §2.

## 12. Seguridad

1. **Sin código remoto.** Solo datos y expresiones acotadas, con topes agregados de coste (§13) validados por servidor **y** pantalla.
2. **La pantalla no hace HTTP.** Solo habla por su WSS autenticado. `send` manda un evento y es el **servidor** quien llama a los webhooks que su dueño configure (HTTPS, sin redirecciones, solo IP públicas comprobadas tras resolver el DNS, 5 s, firma HMAC; reglas en `SERVIDOR.md`). Así una plantilla no puede atacar la red local de la pantalla.
3. **Vigilante:** si un tick tarda más de 250 ms la pantalla descarta la plantilla (vuelve a la anterior) y suma `errors`; si tarda más de `1000/fps` baja su `fps` real (§15).
4. Un `send` se limita a 10/s; el servidor aplica además su propio límite (no se fía de la pantalla).
5. Los assets se escriben a un fichero temporal y solo reemplazan al bueno si el `hash` coincide.
6. TLS validado, token solo en cabecera, `ws://` prohibido. El brillo está limitado por el firmware.

## 13. Límites

| Qué | Máx. | Qué | Máx. |
|---|---|---|---|
| Plantilla (JSON) | 64 KB | Capas | 16 |
| Mensaje por WSS | `limits.msg` (≤1 MB) | Elementos (con `repeat`) | 256 |
| Trama | 8192 B | Reglas · acciones por regla | 64 · 16 |
| Variables · nombre | 128 · 32 | Líneas de tiempo · pistas (total) | 8 · 32 |
| Texto de variable · total | 200 B · 8 KB | Claves de línea de tiempo (total) | 512 |
| Expresión | 200 car. · 128 nodos · prof. 32 | `after` pendientes | 8 |
| `pts` · `d` | 256 · 64 comandos | Cola de eventos | 16 |
| Assets | 32 / 1 MB total | `persist` | 16 |
| Acciones `alert` por plantilla (2.4) | 8 | `ui.desc` · `ui.inputs[x].desc` (2.4) | 160 · 80 car. |
| `screen.brightness` · `limits.brightness` (2.4) | 1–50 · 50 | Mensaje de `alert` | 80 B |

**Topes agregados de coste** (el servidor los valida; la pantalla anuncia los suyos en `hello.limits` y los de la pantalla **prevalecen hacia abajo**):

- Σ (nodos de todas las expresiones × `repeat`) ≤ **4096**.
- Σ (área de la caja de cada elemento, recortada al lienzo) ≤ **8 × el área del lienzo**. Solo la comprueba el **servidor** (estimación con las variables en su valor inicial, A.8); la pantalla se protege con el vigilante de tick.
- Acciones ejecutadas por tick ≤ **512**.
- Σ literales (`pts`, `rows`, textos, `d`) ≤ 12 KB.

## 14. Errores de validación

El servidor devuelve (REST 422, MCP) una lista que un agente pueda corregir sola:

```json
{ "error": "invalid_template",
  "issues": [ { "path": "/layers/0/items/2/x", "code": "expr_syntax",
                "message": "Falta ')' cerca de «=(ventas*2»", "hint": "Cierra el paréntesis" } ] }
```

`path` es un JSON Pointer. Códigos: `expr_syntax`, `expr_unknown_fn`, `expr_too_long`, `unknown_type`, `bad_value`, `bad_range`, `bad_id`, `missing`, `duplicate_id`, `duplicate_key`, `unknown_layer`, `unknown_asset`, `unknown_timeline`, `limit`, `budget_exceeded`, `asset_mismatch`, `unsupported_by_device`, `frag_invalid`, `storage_failed`. El tamaño excesivo (413) también es un `issue` con `path`.

## 15. Orden de un tick

Una plantilla **depende del tiempo** si usa `$t $tick $now $hh $mm $ss $dow $day $mon $year loop tri wave tl playing rnd`, `scroll`, una regla `every`, un `after` pendiente o una línea de tiempo en marcha. Si no, la pantalla duerme y solo se despierta al cambiar algo (mensaje, botón). Si sí, corre a `screen.fps` y duerme hasta el siguiente temporizador.

Cada tick:

1. Aplicar los mensajes y pulsaciones recibidos (en orden de llegada; `vars` antes que `event`).
2. Avanzar relojes: `$t`, `$tick`, `after`, `every`, líneas de tiempo (escriben sus variables).
3. Disparar reglas en el **orden del arreglo `rules`**; reevaluar `change`/`when` hasta 4 pasadas.
4. Evaluar las expresiones que dependen de lo que cambió y las que dependen del tiempo.
5. Componer y repintar solo lo que cambió.

`$t` no cambia dentro de un tick. Si un tick tarda más de `1000/fps`, **no se acumulan ticks**: `$tick` avanza 1.

## 16. Servidor de referencia

Rutas REST, base de datos, MCP, webhooks y vista previa en Atekos: [`SERVIDOR.md`](SERVIDOR.md). Arquitectura del firmware: [`FIRMWARE.md`](FIRMWARE.md).

## 17. Relación con 1.x

- 2.0 **no es compatible** con 1.x. Conviven en el mismo `/ws/device`: manda el `protocol` del `hello`. Una conexión no puede cambiar de protocolo.
- Las pantallas existentes siguen en 1.x (oculto en la web, funcionando). Las nuevas nacen en 2.
- Los contratos y la implementación 1.x no se tocan ni se borran. Decisiones y riesgos: [`DECISIONES.md`](DECISIONES.md).

## 18. Novedades 2.1 (aditivas)

Donde §18 contradiga a §1–§17, manda §18. Toda plantilla 2.0 sigue siendo válida e idéntica.

### 18.1 Capacidad

La pantalla 2.1 anuncia `hello.caps.ext = 1` y `fw` ≥ 2.1.0. Si una plantilla usa algo de §18 (salvo `ui`) y el último `hello` de la pantalla no traía `ext ≥ 1`, el servidor la rechaza con `unsupported_by_device`. Sin `hello` previo, se acepta.

Campos nuevos de la plantilla, todos opcionales: `lists`, `defs`, `functions`, `ui`.

### 18.2 Rotar capas: `cycle`

`{"cycle":["f0","f1","f2"],"by":1}` — 2 a 16 ids de capa distintos y existentes. `by` es número o `=expr` (defecto 1), redondeado según A.1. Admite `if`.

1. `L` = las capas listadas ordenadas de abajo arriba por (z efectivo, índice en el arreglo). z efectivo = el fijado por acción si lo hay; si no, el valor actual de su propiedad `z`.
2. Huecos: `S[0]=z(L[0])`; `S[k]=max(z(L[k]), S[k-1]+1)`.
3. `m = ((by mod n)+n) mod n`. Si `m=0`, no hace nada.
4. Para cada `k`: la capa `L[k]` queda con z fijado `S[(k+m) mod n]` (limitado a ±1 000 000).

Con `by:1` la de arriba baja al fondo del grupo y aparece la anterior; `by:-1` al revés. Las capas no listadas no cambian.

### 18.3 Condicional y bucle

- `{"if":"x>3","then":[…],"else":[…]}` — es una bifurcación cuando tiene `then` (obligatorio, 1–32 acciones; `else` opcional). `if` es una condición (`=` opcional). Sin `then`, `if` sigue siendo la guarda de §9.2.
- `{"for":"i","from":0,"to":"=n-1","do":[…]}` — `for` es un nombre de variable; `from` y `to` (incluido) se evalúan **una vez** y se redondean (A.1). Si `to<from`, no itera. Máx. 256 iteraciones (el resto se descarta). Antes de cada iteración se asigna la variable (como `set`). Admite guarda `if`.
- Anidamiento de listas de acciones (`do`, `then`, `else`) ≤ **4** contando la de la regla. `after` puede ir dentro de `if`/`for`, pero nunca dentro de otro `after`.

### 18.4 Funciones de acciones

`"functions": {"reiniciar": [ …acciones… ]}` (≤16; nombres como §3). `{"call":"reiniciar","args":{"x":"=$w/2","v":0}}`: primero se evalúan **todos** los `args`, luego se asignan como variables y después se ejecuta la función. Admite guarda `if`. Profundidad de llamada ≤ 4: la llamada que la supere se descarta y suma 1 a `errors`. El servidor rechaza la recursión y las funciones inexistentes (`bad_value`).

### 18.5 Expresiones con nombre: `defs`

`"defs": {"choca": "hit(px,py,16,16, tx,0,20,hueco)"}` (≤32). En cualquier expresión o hueco, el nombre vale como la expresión entre paréntesis. Sin `=`. Un `def` puede usar otros (≤8 niveles; un ciclo es error). Los límites de §8.2 se aplican **después** de expandir. El nombre cumple el formato de variable y no puede coincidir con una variable ni una lista.

### 18.6 Listas

`"lists": {"tubos":[0,0,0], "mapa":{"size":64,"fill":0}}` — ≤8 listas, 1–128 números cada una. El nombre cumple el formato de variable y no puede coincidir con una variable ni un `def`.

- Leer: `at('tubos', i)` (`i` redondeado; fuera de rango → 0) y `size('tubos')`. El primer argumento es **siempre un literal** con el nombre de una lista declarada.
- Escribir: `{"put":"tubos","i":expr,"v":expr}` (fuera de rango se ignora) y `{"fill":"tubos","v":expr}`. Los valores se convierten a número.
- Desde el servidor: `vars.v` puede llevar un arreglo de números para una lista declarada: se copia desde el índice 0, lo que falte queda en 0 y lo que sobre se descarta; `null` restaura el valor inicial. Un arreglo para un nombre que no es lista se ignora y suma 1 a `errors`.
- No se persisten ni disparan `change`. Lo que las lee se repinta al cambiar.

### 18.7 Aleatorio y utilidades

| Función / acción | Qué es |
|---|---|
| `rand(a,b)` | entero uniforme entre `a` y `b` **incluidos** (redondeados; si `b<a` se intercambian): `a+floor(u·(b−a+1))`. |
| `rnd(n)` | como en 2.0: `floor(u·max(n,0))`. |
| `{"seed": expr}` | fija la semilla: `state = (uint32(floor(x+½)) XOR 0x9E3779B9)`, y 0 → 1. Desde ahí `u` sale de xorshift32 (`state^=state<<13; state^=state>>>17; state^=state<<5`, en 32 bits), `u = state/2^32`. La secuencia es la misma en la placa y en la vista previa. Sin semilla, la placa usa su generador de hardware. |
| `noise(x)` / `noise(x,s)` | pseudoaleatorio **fijo** en [0,1) para (x,s) redondeados (`s` por defecto 0): no cambia entre ticks. En 32 bits sin signo: `h=x·0x27d4eb2d + s·0x165667b1; h^=h>>>15; h*=0x2c1b3c6d; h^=h>>>12; h*=0x297a2d39; h^=h>>>15; h/2^32`. |
| `hit(ax,ay,aw,ah,bx,by,bw,bh)` | `true` si los dos rectángulos se solapan: `ax<bx+bw && bx<ax+aw && ay<by+bh && by<ay+ah`. |
| `dist(x1,y1,x2,y2)` | distancia euclídea. |

`rand` y `rnd` hacen que la expresión dependa del tiempo; `noise`, `hit` y `dist` no.

### 18.8 Disparador y predefinidas

- `{"on":"frame","do":[…]}`: una vez por tick, en el orden del arreglo `rules`. Hace que la plantilla dependa del tiempo (corre a `screen.fps`).
- `$id`: texto, el `deviceId` (`md-…`). `$uid`: número sin signo de 32 bits formado por los últimos 8 hex del `deviceId`.
- Las **constantes por placa** (nombre del sitio, número de mesa…) las guarda el servidor por pantalla y las mezcla en las `vars` que envía: para la plantilla son variables normales.

### 18.9 `ui`: cómo se maneja la plantilla (solo servidor)

```json
"ui": { "title": "Flappy",
  "inputs": { "vel": { "label": "Velocidad", "type": "number", "min": 1, "max": 8, "step": 1 } },
  "presets": [ { "name": "Reiniciar", "event": "reiniciar" }, { "name": "Difícil", "vars": { "vel": 6 } } ],
  "buttons": { "btn0.down": "Saltar" } }
```

`type` ∈ `number|text|bool|color|list` (`options`: lista de valores para elegir); ≤32 `inputs`, ≤16 `presets`. El servidor **quita `ui`** antes de enviar la plantilla. Lo que la pantalla **recibe** (variables, listas y nombres de `on:event`) y lo que **manda** (nombres de `send`) se deduce de la plantilla; `ui` solo le pone etiquetas y atajos.

### 18.10 Estado en vivo

Servidor → `{"type":"cmd","op":"state"}`. Pantalla → `{"type":"state","tpl":{"id","rev"}|null,"vars":{…},"lists":{…},"z":{"capa":n},"rot":0,"brightness":18,"fps":20,"errors":0,"uptime":12345}` en una sola trama (≤8192 B): si no cabe se omite `lists` y, si aún no cabe, variables del final. `z` lleva solo los órdenes fijados por acciones.

### 18.11 Límites 2.1

Acciones por lista (`do`, `then`, `else`, función) ≤ **32** · acciones escritas en toda la plantilla ≤ **512** · acciones ejecutadas por tick ≤ **1024** (cada acción cuenta 1, cada iteración de `for` otra; el exceso se descarta y suma a `errors`; sustituye a los 512 de §13) · anidamiento ≤ 4 · funciones ≤ 16 · `defs` ≤ 32 · listas ≤ 8 × 128 · `for` ≤ 256.

## 19. Novedades 2.2 (aditivas)

Firmware ≥ 2.3.0. Nada de 2.0/2.1 deja de valer y `hello.caps.ext` sigue en 1.

- **Persistencia** (§10.5): por `id` de plantilla, pronto y antes de reiniciar o de cambiar de plantilla; restaurada en cada carga.
- **Memoria disponible:** `hello` e `info` traen `"mem":{"heap":123456,"block":65536,"fs":1500000,"arena":40960,"state":8192}`, todo en bytes. `heap` (RAM libre), `block` (mayor bloque libre contiguo) y `fs` (almacenamiento libre) se **miden** al mandar el mensaje; `arena` (memoria de la plantilla compilada) y `state` (tope de la respuesta de `cmd state`) son los de la pantalla. Sirve para saber cuánto se le puede mandar; los topes de `limits` siguen mandando. Una pantalla anterior no lo trae.
- **Sin internet:** con una plantilla guardada, al arrancar la pantalla no la dibuja ni la avanza hasta conectar con el servidor, o hasta que sin conexión (a los 15 s se avisa) alguien pulse el botón; esa pulsación no llega a la plantilla.

## 20. Novedades 2.4 (aditivas, salvo lo marcado «cambia»)

Firmware ≥ 2.4.0, `hello.caps.ext = 2`, `hello.limits.brightness = 50`. Nada de 2.0–2.2 deja de valer. Donde §20 contradiga a §1–§19, manda §20. El servidor rechaza con `unsupported_by_device` lo que use `alert`, `screen.brightness` o `$brightness` si el último `hello` no trae `ext ≥ 2` (sin `hello` previo, se acepta); `cmd press`/`cmd reset` solo se mandan con `ext ≥ 2`.

### 20.1 Alertas

**Pantalla → servidor** (§10.3):

```json
{ "type":"alert", "id":12, "code":"low_signal", "level":"warn", "msg":"WiFi débil (-84 dBm)", "data":{"rssi":-84} }
```

`id` sale del **mismo contador** que `event`, con el mismo reintento cada 5 s y `ack {"of":"alert","id"}` del servidor (dedupe por `(boot, id)` compartido). `code` `[a-z0-9_]{1,24}`; `level` ∈ `info|warn|error`; `msg` ≤ 80 B; `data` ≤ 8 escalares; la pantalla añade siempre `up` (segundos desde el arranque) y `at` (hora Unix de la placa, si tiene hora). La pantalla manda **como mucho una alerta por `code` cada 60 s**.

**Alertas de sistema** (las genera el firmware): `low_signal` (RSSI ≤ −80 dBm sostenido 30 s; al recuperar, `signal_ok` info) · `low_memory` (heap < 30 KB o bloque < 16 KB) · `storage_full` (almacenamiento libre < 64 KB) · `template_error` (una plantilla rechazada o `errors` sube; `data`: `errors`, `kind`, `detail`, `tpl`) · `template_dropped` (error: el vigilante de 250 ms descartó la plantilla; `data`: `tpl`, `tick_ms`, `zones`, `limit_ms`) · `reconnected` (info, al volver tras ≥ 30 s sin servidor). El servidor las guarda como `kind:'alert'`, las publica y pueden disparar acciones HTTP (`alert:<code>`).

**Acción de plantilla** (§9.2):

```json
{ "alert": "temp_alta", "level": "warn", "msg": "Pasó de {limite} °", "if": "temp>=limite" }
```

- `alert` (`[a-z0-9_]{1,24}`) y `msg` son obligatorios; `level` por defecto `info`; admite `if`.
- `msg` es `=expr` o un texto con huecos (§8.4); `==…` es el literal `=…`. Se evalúa al ejecutar la acción y se **trunca a 80 B** (en límite de carácter). Un `msg` literal de más de 80 B se rechaza con `limit`; uno con huecos o `=expr` no se comprueba al validar.
- Va por el mismo canal que las alertas de sistema (incluido el límite de 1 por `code` cada 60 s, que aplica el canal, no el motor de plantillas). Cuenta como una acción más (§18.11).
- ≤ **8** acciones `alert` escritas por plantilla (contando funciones); más → `limit`.
- Necesita `caps.ext ≥ 2`.

### 20.2 Brillo (cambia)

- `screen.brightness` (opcional, entero **1–50**): el brillo que la plantilla pide **al cargarse**. Más que `limits.brightness` (50 por defecto) → `limit`; fuera de 1…100 o no entero → `bad_range`/`bad_value`; solo literal (sin `=expr`).
- El brillo que fija una plantilla (el campo o la acción `{"brightness":n}`) **vale solo mientras esa plantilla está activa**: al cargar otra (o con `cmd clear`) vuelve el **brillo base**. `cmd brightness {percent}` fija el base y el actual; el base de fábrica es `BACKLIGHT_PERCENT` (18). El base y la zona horaria sobreviven al cambio de plantilla.
- Predefinida de solo lectura `$brightness` (0–100): el brillo **actual** (el de la plantilla si lo fijó, si no el base). Ej.: `{"brightness":"=$brightness+10"}`. Se llama así y no `$b…` para no confundirse con `$b0…$b15`.
- `hello.limits.brightness` = tope real de la pantalla (50). La acción `brightness` sigue aceptando 0–100 en el contrato; la pantalla lo limita a ese tope.
- Necesitan `caps.ext ≥ 2`: `screen.brightness` y `$brightness` (la acción `brightness` ya existía).

### 20.3 `ui.desc`, `ui.frase` y resumen derivado (solo servidor)

`ui.frase` (texto ≤ 240 caracteres, opcional) es la plantilla dicha en una frase, con datos entre llaves (`{total}`): cada llave nombra una variable o una lista de la plantilla; otra cosa → `bad_value`. El panel la muestra y cada dato se cambia tocándolo. Como el resto de `ui`, no llega a la pantalla.

`ui.desc` (texto ≤ 160 caracteres) y `ui.inputs[x].desc` (≤ 80) describen la plantilla y cada control para personas y para IA; el servidor quita `ui` antes de enviar (§18.9), así que no pesan en la pantalla. Superarlos → `limit`. Las instrucciones largas (markdown ≤ 16 KB, ligadas al `id` de plantilla) viven en el servidor y **nunca** van a la pantalla.

El servidor y la web deducen un **resumen operativo** de la plantilla con `deriveTemplateDocs(template)` (`@atekos/shared/v2`): `vars` (`name`, `type`, `initial`, `persist`, `label?`, `desc?`, `min/max/step/options?`, `example` listo para `set_vars`), `lists`, `listens` (reglas `on:event`, con el nombre del preset que las manda), `sends` (acciones `send` con las claves de `data`), `buttons` (reglas `btn*` con su etiqueta de `ui.buttons`), `presets` y `brightness`.

### 20.4 Mensajes servidor → pantalla (`ext ≥ 2`)

- `{"type":"cmd","op":"press","btn":0,"kind":"short"|"long"}`: la pantalla lo inyecta como una pulsación física por el mismo camino que `btn0.*` (`short`: bajada y subida a los 120 ms; `long`: bajada, 800 ms, subida). **No** cuenta como el «pulsa para despertar» de §19 ni abre el portal.
- `{"type":"cmd","op":"reset","mode":"soft"|"hard"}`: tras 2 s mostrando el aviso, borra y reinicia. `soft`: WiFi, plantilla, assets y variables guardadas; conserva identidad, token y vínculo. `hard`: además token, secreto y configuración de servidor; la pantalla se registra de nuevo.
- `close 1008 'unlinked'` (o un 401 en el WSS): la pantalla borra su token y su caché y se vuelve a registrar.

Los esquemas de estos mensajes y de las REST/SSE de 2.4 viven en `packages/shared/src/v2/m24.ts`; la especificación funcional, en `SPEC-2.4.md`.

### 20.5 Conformidad 2.4

`conformance/render/` gana `brillo-predefinida`, `brillo-plantilla`, `alerta-accion` y `plantilla-cambio-variables`, y `expr.json` dos casos de `$brightness`. El formato ampliado (`baseBrightness`, `cmdBrightness`, `load`, `expectAlerts`) está en `conformance/README.md`.

---

# Apéndice A — Reglas exactas (normativo)

Para que dos implementaciones den el mismo píxel. Todo en **aritmética entera de 64 bits** (en TypeScript, `BigInt` donde un producto pase de 2^53). Se usan coordenadas **dobladas**: el centro del píxel `(px,py)` es `C=(2px+1, 2py+1)` y cualquier coordenada de forma `v` pasa a `2v`.

## A.1 Enteros

`int(v) = floor(v+0.5)` limitado a [-4096,4095]. NaN → 0. ±Infinito → los extremos.

## A.2 Rasterización

- **Rect** `[x,x+w)×[y,y+h)`. Con radio `r' = min(r, ⌊w/2⌋, ⌊h/2⌋)`, las esquinas son círculos de radio `r'` centrados en `(x+r', y+r')`, etc.
- **Círculo** centro `(cx,cy)`, radio `r`: dentro si `(2px+1−2cx)² + (2py+1−2cy)² ≤ (2r)²` (nunca hay empate).
- **Elipse** `(rx,ry)`: dentro si `dx²·ry² + dy²·rx² ≤ 4·rx²·ry²` con `dx=2px+1−2cx`, `dy=2py+1−2cy`.
- **Contorno interior** (`rect`, `circle`, `ellipse`, `arc`): píxeles dentro de la forma y **fuera** de la forma interior: el rect `(x+lw,y+lw,w−2lw,h−2lw)` con radio `max(r−lw,0)`; el círculo `r−lw`; la elipse `(rx−lw, ry−lw)`. Si el interior no existe, todo es contorno.
- **Arco:** ángulos enteros. Tabla `S[i]=round(sin(i°)·16384)`, `i=0…359`, `cos(i)=S[(i+90) mod 360]`; las direcciones apuntan con **y hacia abajo**. Con direcciones `A` (de `start`) y `B` (de `end`), `u` el vector del centro al píxel y `cross(a,b)=a.x·b.y−a.y·b.x`: barrido horario `s` (0<s<360): si `s≤180`, dentro si `cross(A,u)≥0` y `cross(u,B)≥0`; si `s>180`, dentro si **no** (`cross(B,u)≥0` y `cross(u,A)≥0`). El anillo es el contorno interior de la elipse/círculo; con `fill` es la elipse entera ∩ sector. `ccw` intercambia `start` y `end`.
- **Línea:** `A=(2x1+1,2y1+1)`, `B=(2x2+1,2y2+1)`, `v=B−A`, `w=C−A`, `cross=v.x·w.y−v.y·w.x`, `L²=v·v`, `dot=v·w`. Dentro de la banda si `cross² < lw²·L²` (cuando `cross≥0`) o `cross² ≤ lw²·L²` (cuando `cross<0`), es decir `−lw/2 ≤ d < lw/2`; y, con `cap:"butt"`, `0 ≤ dot ≤ L²`. Con `cap:"round"` se añaden los discos `|C−A|² ≤ lw²` y `|C−B|² ≤ lw²`. Si `A==B` dibuja un cuadrado `lw×lw` con esquina `(x1−⌊(lw−1)/2⌋, y1−⌊(lw−1)/2⌋)`. `dash:[on,off]`: el píxel se pinta si `(k mod (on+off)) < on`, con `k` = distancia del píxel al origen medida en el **eje mayor** de la línea.
- **Polígono:** relleno **par-impar**, un píxel entra si su centro lo hace; una arista cuenta si `y0 ≤ yc < y1` o `y1 ≤ yc < y0` (semiabierto) y se compara el cruce con `xc` exactamente (productos cruzados, sin dividir).
- **Trazo de `poly`/`path`:** por cada segmento aplanado, la banda de `line` (mismas coordenadas `2v+1`, `cap:"butt"`) más, en sus dos extremos `V`, el disco `|C−V|² < lw²` (estricto). Un segmento degenerado es solo el disco.
- **Bézier:** 24 tramos; el punto `i` es `floor((Σ coef·p + den/2) / den)` con `t=i/24` y coeficientes enteros: cuadrática `((24−i)², 2i(24−i), i²)/576`, cúbica `((24−i)³, 3i(24−i)², 3i²(24−i), i³)/13824`.
- **Sprite, `pixels`, `image`:** píxel a píxel; `scale` repite cada píxel `s×s`; `flip` invierte antes de escalar.
- **Texto:** mapas de bits de `fonts/`; un glifo de 4 bpp tiene alfa `cobertura·17`.

## A.3 Color y mezcla

- `#RRGGBB` → RGB565 por truncamiento: `r>>3`, `g>>2`, `b>>3`. El lienzo es RGB565.
- Para mezclar, cada canal se **expande a 8 bits por replicación de bits** (`(r5<<3)|(r5>>2)`, `(g6<<2)|(g6>>4)`).
- `a = floor(alpha·255+0.5)`; `div255(t) = ((t+128)·257)>>16`. Mezcla: `out = div255(src·a + dst·(255−a))`, y se vuelve a truncar a 565. Alfas de elemento y capa se multiplican `div255(a1·a2)`.
- **Conformidad:** los píxeles de color opaco coinciden **exactamente**; los mezclados toleran ±3 por canal de 8 bits.

## A.4 Funciones

- `min/max` (2–8 args), `clamp(x,lo,hi)=min(max(x,lo),hi)`, `round=floor(x+½)`, `int` = truncar hacia 0, `sign` ∈ {-1,0,1}, `sqrt(x<0)=0`.
- `pow(a,b)`: `b` se redondea y se limita a [-16,16]; multiplicación repetida; `0^negativo = 0`.
- `sin(x)/cos(x)`: `T[i]=round(sin(i°)·2^30)/2^30`, `i=0…360`; `i=floor(x mod 360)`, `f` la parte fraccionaria; `sin = T[i]+(T[i+1]−T[i])·f`; `cos(x)=sin(x+90)`.
- `lerp(a,b,t)=a+(b−a)·t`; `map(x,a1,b1,a2,b2) = a2 + (x−a1)·(b2−a2)/(b1−a1)`, y `= a2` si `a1==b1` (sin recorte).
- `loop(ms)`: `ms≤0 → 0`; si no `($t mod ms)/ms`. `tri(ms)=1−|2·loop−1|`. `wave(ms)=½−½·cos(360·loop)`. `ease(t,m)`: `t` limitado a [0,1]; `'in'=t²`, `'out'=1−(1−t)²`, `'inout'= t<½ ? 2t² : 1−2(1−t)²`; otro `m` → `t`.
- `tl('x')` ms transcurridos de la línea (0 si no existe); `playing('x')` booleano.
- Texto cuenta **puntos de código**: `len`; `sub(s,ini,n)` base 0, `ini<0→0`, `n<0→0`, fuera de rango → `""`; `upper/lower` solo ASCII; `pad(x,w,ch)` rellena por la **izquierda** con el primer carácter de `ch` (defecto espacio) hasta `w≤200`, sin truncar.
- `fix(n,d)`, `d` limitado a [0,6]: `s=floor(|n|·10^d+½)`, se escribe `s` con `d` decimales y signo `-` solo si `n<0` y `s≠0`. `group(n,sep)`: parte entera de `fix(n,0)` con `sep` (≤3 caracteres) cada 3 cifras.
- `rgb(r,g,b)`: cada canal `floor(x+½)` limitado a [0,255]. `hsv(h,s,v)`: `h mod 360`, `s,v∈[0,1]`; `c=v·s`, `x=c·(1−|(h/60 mod 2)−1|)`, `m=v−c`; el sector `⌊h/60⌋` da `(r,g,b)` = `(c,x,0) (x,c,0) (0,c,x) (0,x,c) (x,0,c) (c,0,x)`; canal = `floor(255·(·+m)+½)`. `mix(c1,c2,t)`: `t` en [0,1]; por canal RGBA (alfa ausente = 255) `floor(a+(b−a)·t+½)`; devuelve `#rrggbb` (`#rrggbbaa` si algún alfa<255).
- `pick(i,…)`: `i` redondeado y limitado a [0, n−1].

## A.5 Número ↔ texto

`texto(x)`: si no es finito → `"0"`; `|x|` se limita a 9·10⁹; `s=floor(|x|·10⁶+½)`; parte entera `⌊s/10⁶⌋`; fracción de 6 cifras sin ceros finales (y sin punto si es 0); signo `-` solo si `x<0` y `s≠0`. No se usa `printf` ni `toFixed`.

## A.6 Igualdad y orden

«Legible como número» = número, booleano (1/0) o texto que cumple `^-?\d+(\.\d+)?$`.

## A.7 Hash

`hash` de un asset = primeros **16 hex** de `SHA-256( ASCII("fmt|z|w|h|n|key|") ‖ bytes de data tras decodificar el base64 )`, con `key` vacío si no hay. La pantalla **lo verifica** antes de aceptar el asset. `rev` (plantilla) = primeros 16 hex de SHA-256 del JSON canónico; la pantalla lo usa solo como clave de caché (confía en TLS).

## A.8 Precisiones

- **Números literales:** solo `\d+(\.\d+)?` (`.5`, `1.`, `1e3` son error); no hay `+` unario. `'5'+1` es `"51"` (el texto manda en `+`). El orden de textos es por puntos de código.
- **Evaluación:** `&&`, `||` y `?:` hacen cortocircuito; los argumentos de función se evalúan todos. NaN/∞ → 0 en **cada** operación y suma 1 a `errors` (dividir por cero no suma). `-0` es `0`. Argumentos enteros (`sub`, `pad`, `fix`) se redondean `floor(x+½)`. `pow` multiplica `|b|` veces y, si `b<0`, hace `1/p` al final.
- **`tl('x')`** es la posición dentro de `[0,dur]`. `$online` y `$b0…$b15` son booleanos. Fuera de `repeat`, `$i` vale 0 (el servidor lo rechaza en plantillas por ser un error probable).
- **`text`:** el salto de línea es el carácter LF o la secuencia `\n`; una `}` suelta es error.
- **Plantilla:** el servidor **rechaza** propiedades desconocidas (la pantalla puede ignorarlas) y literales fuera de rango (`bad_range`). `key` de un asset va en hex **minúsculas**.
- **`hello.limits`:** `tpl`, `msg`, `assets` en bytes; `vars` número; `nodes` Σ nodos×`repeat`; `keys` claves totales.
- **Acciones por tick (≤512):** la pantalla cuenta las ejecutadas y descarta el resto; el servidor acota estáticamente.
- **Área estimada (servidor):** con las variables en su valor inicial, `$t=0`, `$i` por repetición; cuenta lo oculto por expresión (excluye solo `show:false` literal); texto sin `w` = `0,6·size` por carácter; `line`/`poly`/`path` incluyen el trazo; se ignora `clip`.

## A.9 Detalle del renderizador y la semántica

Las reglas R2–R19 de [`conformance/AMBIGUITIES.md`](conformance/AMBIGUITIES.md) («Renderizador»: cuerda y puntas de arco, composición de capas, `erase`, orden del tick, `after`/`every`/`change`, líneas de tiempo, `send`) y los vectores de `conformance/` son **normativos**.
- **Anidamiento:** más de **48** niveles sintácticos (paréntesis incluidos) es `expr_too_long`.
- **Literales:** un `text` o `d` literal de más de **2048 bytes** se rechaza (`limit`).
- **Memoria de texto:** textos evaluados, `path` con huecos y paletas comparten **12 KB**; la instancia que no quepa no se dibuja y suma 1 a `errors`. Es un límite de la pantalla: la vista previa no lo simula.
- **`ack` de la pantalla:** `reason` puede ser además `bad_id`. `dash:[0,0]` no es válido.

- **Eventos:** la pantalla envía **uno cada vez**: no manda el siguiente hasta recibir el `ack` del anterior (con `id` creciente, así un descarte nunca se confunde con un duplicado).
- **Mensajes que no son `asset`:** la pantalla solo garantiza recibir hasta `min(limits.msg, limits.tpl)` bytes; el servidor reparte unas `vars` mayores en varios mensajes (`replace` y luego `set`).
