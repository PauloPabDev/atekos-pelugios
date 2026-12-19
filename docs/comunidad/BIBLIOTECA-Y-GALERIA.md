# Biblioteca de plantillas y galería

## Biblioteca (de cada usuario)

Una plantilla es un elemento propio, sin pantalla: `library_templates` guarda el JSON y una copia de sus imágenes.
Sin placa se puede crear, ver animada, probar sus botones, editar y publicar.

- Entra por: ejemplo o plantilla en blanco, JSON propio, «guardar en mi biblioteca» desde una pantalla, o
  «instalar» desde la galería.
- Sale por: «enviar a una pantalla». Nunca pisa otra plantilla ni otra imagen de la pantalla: si el id está ocupado,
  se renombra (`reloj-2`). Reenviar la misma plantilla de la biblioteca actualiza la suya.
- Cupo: 100 plantillas y 20 MB por usuario.

## Galería (pública)

Se ve y se busca sin cuenta. Instalar, dar me gusta, comentar, reportar y publicar piden cuenta.

- **Publicar** copia la plantilla de la biblioteca: título, descripción, «cómo está hecha», etiquetas, enlace a
  GitHub, guía (skill) y licencia **CC BY 4.0**.
- **Remezcla**: publicar una plantilla instalada de otra persona la marca como remezcla y enlaza al original.
- **Remezclar**: en el detalle de una publicación ajena, «Remezclar» la guarda en tu biblioteca y la abre en Editar.
- **Moderación**: la primera publicación de cada cuenta queda **en revisión** hasta que un administrador la aprueba
  en Plaza → Revisión; mientras tanto solo la ven su autor y los administradores. Con una aprobada, las siguientes
  salen directas. Un administrador puede retirar cualquiera después; los reportes también se ven en Plaza → Revisión.
  Actualizar una retirada la deja pendiente, no la devuelve sola. Las de un administrador salen directas.
- **Oficiales**: lo que publica un administrador lleva el sello «Oficial». En Plaza → Plantillas oficiales se
  publican los ejemplos de Atekos con un botón, para que la galería no arranque vacía.
- **Favoritas**: «Mis favoritas» filtra las que te gustan (`?liked=true`).
- **Cifras**: me gusta, uno por cuenta; descargas, cuentas distintas que la instalaron; en uso, pantallas que la
  tienen activa ahora. El autor no suma descargas propias.
- El correo nunca se muestra: el autor es el nombre de usuario.

## Aprende

`/aprende` muestra las 7 guías (`docs/metadisplay2/skills`, las mismas del MCP) sin cuenta, en orden y legibles en la
web. La API las sirve en `/api/v1/skills` y `/api/v1/skills/:nombre`.

## Mis datos (Cuenta)

- Enlaces a mis publicaciones, mis favoritas y mi biblioteca.
- **Descargar mis datos**: `GET /api/v1/auth/me/export`, un JSON con la cuenta, dispositivos, pantallas, biblioteca,
  publicaciones, comentarios, me gusta, instaladas y el nombre de los tokens. Nunca la contraseña ni secretos.
- **Borrar la cuenta**: `DELETE /api/v1/auth/me` con `{ password }`. Desvincula sus pantallas y borra sus
  dispositivos con los mismos casos de uso de siempre (cierran sockets y limpian cachés), borra el usuario (lo demás
  cae en cascada), su historial en Mongo y todas sus sesiones. Las copias que otros instalaron siguen.
- Solo con sesión: un token de la API o del MCP no descarga ni borra la cuenta.

## Registro

Límite propio aparte del general: `REGISTER_PER_HOUR` cuentas nuevas por IP y hora (10 por defecto; 0 = sin tope).

## Administradores

Variable de entorno `ADMIN_USER_IDS`: ids de usuario separados por comas. Cada quien ve el suyo en
`/api/v1/auth/me`. Sin ella no hay administradores: nada se puede retirar y la Plaza no aparece.

## Pendiente antes de abrirlo al público

- Términos de uso y política de datos (en Colombia, Ley 1581 de 2012).
- Inicio de sesión con Google y verificación de correo (segunda entrega).
- Herramientas MCP de biblioteca y galería.
