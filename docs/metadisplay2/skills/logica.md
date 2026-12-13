# Lógica: condiciones, bucles, funciones, listas y azar

Todo esto es 2.1: la placa necesita firmware 2.1 (si no, `unsupported_by_device`).

## Condiciones y bucles

- Guarda: cualquier acción admite `"if"`.
- Bifurcación: `{ "if": "x>3", "then": [ … ], "else": [ … ] }`.
- Bucle: `{ "for": "i", "from": 0, "to": "=n-1", "do": [ … ] }` (incluye `to`; máx. 256 vueltas).
- Las listas de acciones se anidan como mucho 4 niveles: usa funciones.

## Funciones y defs

`functions` son listas de acciones con nombre: `{ "call": "mover", "args": { "dx": 4 } }` asigna primero los argumentos como variables y después ejecuta. Sin recursión. `defs` son expresiones con nombre (sin `=`), útiles para no repetir condiciones.

## Listas

`"lists": { "xs": [0,0,0], "mapa": { "size": 64, "fill": 0 } }` (≤8 listas de 1–128 números). Leer: `at('xs', i)` y `size('xs')`, con el nombre literal. Escribir: `{ "put": "xs", "i": 0, "v": 5 }` y `{ "fill": "xs", "v": 0 }`. Desde el servidor: `set_vars` con un arreglo, `{ "xs": [1,2,3] }`.

## Azar

`rand(a,b)` da un entero entre `a` y `b` incluidos; `{ "seed": 7 }` hace la secuencia repetible; `noise(x)` es fijo para cada x (no cambia entre fotogramas: ideal para estrellas o terreno).

```json plantilla
{ "id": "barras", "screen": { "rot": 90 }, "vars": { "n": 6, "i": 0, "v": 0, "max": 0 },
  "lists": { "alto": { "size": 6, "fill": 10 } },
  "defs": { "ancho": "floor($w/n)" },
  "functions": {
    "sortear": [
      { "set": { "max": 0 } },
      { "for": "i", "from": 0, "to": "=n-1", "do": [ { "call": "una", "args": { "v": "=rand(20,130)" } } ] }
    ],
    "una": [
      { "put": "alto", "i": "=i", "v": "=v" },
      { "if": "v > max", "then": [ { "set": { "max": "=v" } } ] }
    ]
  },
  "layers": [
    { "id": "barras", "items": [
      { "type": "rect", "repeat": 6, "x": "=$i*ancho+2", "y": "=160-at('alto',$i)", "w": "=ancho-4", "h": "=at('alto',$i)", "fill": "=at('alto',$i)==max?'#FFD93D':'#66F3BF'" },
      { "type": "circle", "repeat": 20, "x": "=noise($i)*$w", "y": "=noise($i,1)*30", "r": 1, "fill": "#FFFFFF" }
    ] }
  ],
  "rules": [
    { "on": "start", "do": [ { "seed": 7 }, { "call": "sortear" } ] },
    { "on": "btn0.short", "do": [ { "call": "sortear" } ] }
  ] }
```

```json vars
{ "alto": [20, 40, 60, 80, 100, 120], "max": 120 }
```

Límites: 32 acciones por lista, 512 escritas y 1024 ejecutadas por tick (cada vuelta de `for` cuenta).
