# Enlaces entre pantallas

Un **enlace** junta de 2 a 5 pantallas. Cuando una hace `send` con el evento del enlace, el servidor lo
reenvía como `event` a las demás. Sirve para mandar un mensaje a la pantalla de otra persona, un latido, un
ping pong, un chat corto o mantener varias pantallas sincronizadas.

## Tipos

| Tipo          | La pantalla manda (`send`) | Las demás reciben (`event`)                    | Permiso en la pantalla ajena |
| ------------- | -------------------------- | ---------------------------------------------- | ---------------------------- |
| `mensaje`     | `mensaje` con `texto`      | `mensaje` con `v: {texto, de}`                 | `mensajes`                   |
| `latido`      | `latido`                   | `latido` con `v: {de}`                         | `mensajes`                   |
| `pelota`      | `pelota`                   | `pelota` con `v: {de}`                         | `mensajes`                   |
| `chat`        | `chat` con `texto`         | variables `chat1`…`chat4` y `chat` con `{de}`  | `mensajes` y `datos`         |
| `sincronizar` | `sync` con sus datos       | `sync` con `v: {…datos, de}`                   | `mensajes` y `datos`         |

`de` es el usuario dueño de la pantalla que mandó. En `chat` la línea nueva queda en `chat4` (la más
antigua en `chat1`) en todas las pantallas del enlace, también en la que escribió; las líneas se guardan 30 días.

## Quién puede qué

- **Crear**: cualquier persona, con pantallas suyas o compartidas con ella con el permiso `mensajes`. Como
  mucho 10 enlaces propios.
- **Recibir**: una entrega de la pantalla X a la pantalla Y sale si, en ese momento:
  - X e Y son del mismo dueño, o
  - Y es de quien creó el enlace (lo aceptó al crearlo), o
  - el dueño de X es invitado activo de Y, sin pausa, con los permisos del tipo.

  Un bloqueo entre los dos dueños corta siempre. Nada queda concedido: quitar un permiso o pausar el acceso
  vale para la siguiente entrega.
- **Pausar o cambiar pantallas**: quien lo creó (`PATCH /links/:id`).
- **Salir**: el dueño de una pantalla del enlace la saca con `DELETE /links/:id`. Si lo hace quien lo creó,
  el enlace se borra.
- **Tope**: 30 eventos por minuto por enlace. Así un ping pong entre reglas no se desboca.

## API (sesión)

```
GET    /api/v1/links                     los míos y los que tienen una pantalla mía
POST   /api/v1/links                     {name, kind, displays: [id, id, …]}
PATCH  /api/v1/links/:id                 {name?, paused?, displays?}
DELETE /api/v1/links/:id
```

Las pantallas van por su id (uuid): así entran también las compartidas, cuyo `md-…` no se muestra.

## Escena mínima

Cada tipo de enlace trae su escena lista en `LINK_SCENES` (`@atekos/shared`). Las reglas de la de mensaje son estas:

```json
{
	"vars": { "texto": "", "de": "", "nuevo": false },
	"rules": [
		{
			"on": "event",
			"name": "mensaje",
			"do": [{ "set": { "nuevo": true } }, { "after": 15000, "id": "visto", "do": [{ "set": { "nuevo": false } }] }]
		},
		{ "on": "btn0.short", "do": [{ "send": "mensaje", "data": { "texto": "Pienso en ti" } }] }
	]
}
```

El servidor pone `texto` y `de` en la pantalla que recibe antes de disparar `mensaje`. El contrato completo está en `get_display_guide`.
