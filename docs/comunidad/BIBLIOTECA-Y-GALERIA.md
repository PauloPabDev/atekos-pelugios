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
- **Moderación**: publicar es libre. Un administrador puede retirar una publicación después; los reportes se ven en
  Plaza → Revisión. Actualizar una retirada la deja pendiente, no la devuelve sola. Aprobar la primera publicación de
  cada persona queda para una siguiente entrega.
- **Cifras**: me gusta, uno por cuenta; descargas, cuentas distintas que la instalaron; en uso, pantallas que la
  tienen activa ahora. El autor no suma descargas propias.
- El correo nunca se muestra: el autor es el nombre de usuario.

## Administradores

Variable de entorno `ADMIN_USER_IDS`: ids de usuario separados por comas. Cada quien ve el suyo en
`/api/v1/auth/me`. Sin ella no hay administradores: nada se puede retirar y la Plaza no aparece.

## Pendiente antes de abrirlo al público

- Términos de uso y política de datos (en Colombia, Ley 1581 de 2012).
- Borrar la cuenta y descargar mis datos.
- Inicio de sesión con Google y verificación de correo.
- Herramientas MCP de biblioteca y galería.
- Límite propio para el registro de cuentas.
