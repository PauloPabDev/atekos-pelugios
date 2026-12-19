# Plaza

**Solo administradores.** No está aprobada para el público: la API responde 404 a cualquier otra cuenta y la web no
muestra la sección.

## Para qué

La galería sirve para encontrar plantillas; la Plaza, para volver: ver qué hay de nuevo, proponerse algo y aprender
de otros.

## Qué incluye

| Sección | Qué es | De dónde sale |
|---|---|---|
| Actividad | Publicaciones, remezclas y comentarios recientes | Se calcula de la galería |
| Retos | Propuesta con fecha de cierre; participa quien publica con su etiqueta | Los crea un admin |
| Creadores | Perfiles con sus cifras y «Seguir» | Se calcula; seguir se guarda |
| Colecciones | Selecciones de publicaciones | Las crea un admin |
| Aprende | Las 7 guías que ya sirve el MCP (también públicas en `/aprende`) | `docs/metadisplay2/skills` |
| Revisión | Publicaciones pendientes y reportes | La galería |

## Arranque (contenido inicial)

1. Publicar desde la biblioteca los ejemplos (reloj, pomodoro, flappy, mascota, tablero) con sus notas.
2. Una colección «Primeros pasos» con tres de ellos.
3. Primer reto: **Tu mejor reloj**, etiqueta `reto-reloj`, dos semanas.
4. Invitar a unas pocas personas a publicar antes de abrir la Plaza.

## Normas de la comunidad (borrador)

- Publica lo que hayas hecho tú o puedas compartir con CC BY 4.0, y acredita de dónde partiste.
- Sin datos personales dentro de la plantilla (nombres, teléfonos, direcciones).
- Sin contenido ofensivo, engañoso ni marcas o personajes ajenos sin permiso.
- Los comentarios son sobre las plantillas. Lo que incumpla se puede reportar; un admin lo oculta.

## Cuándo abrirla

Cuando haya al menos 5 personas publicando y alguien que mantenga los retos. Abrirla es quitar la comprobación de
administrador de `/api/v1/plaza` (menos la revisión) y mostrar la pestaña.
