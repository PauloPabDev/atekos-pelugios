# Servidor MCP: la IA gestiona dispositivos y pantallas

La API trae un servidor [MCP](https://modelcontextprotocol.io) para que un asistente (Claude Code, claude.ai, Claude Desktop, ChatGPT, Cursor…) gestione en nombre de un usuario sus dispositivos y sus pantallas MetaDisplay: diseñar y guardar plantillas, verlas sin placa, subir imágenes, enviar datos, eventos y comandos, y leer lo que manda la pantalla.

Las pantallas nuevas usan **MetaDisplay 2** ([contrato](metadisplay2/README.md)). Las herramientas 1.x siguen funcionando, solo para las pantallas 1.x.

El acceso se autoriza con **OAuth 2.1**. El usuario aprueba la conexión en la web con su sesión y la puede revocar cuando quiera.

| | |
|---|---|
| URL del MCP | `https://<tu-dominio>/api/v1/mcp` (prod: `https://atekos.toxolinko.site/api/v1/mcp`; dev: `http://localhost:8080/api/v1/mcp`) |
| Transporte | Streamable HTTP sin estado: un `POST` por mensaje JSON-RPC y respuesta en JSON. No hay stream `GET` ni sesiones. |
| Autorización | OAuth 2.1 con registro dinámico de clientes (DCR), PKCE S256 y refresh tokens con rotación. |
| Código | `apps/api/src/mcp/` (servidor y ruta) y `apps/api/src/modules/oauth/` (servidor de autorización). |

## Arquitectura

La API es a la vez **servidor de autorización** y **servidor de recursos**. El MCP no reenvía tokens ni llama a la REST: llama a los mismos casos de uso (`c.devices.*`, `c.displays.*`). Por eso los permisos, la validación, la caché de Redis, el log de eventos y el envío en vivo a las pantallas son idénticos a los de la web.

```mermaid
sequenceDiagram
  autonumber
  participant IA as Cliente MCP (Claude)
  participant N as Navegador del usuario
  participant W as Web (/autorizar)
  participant A as API
  IA->>A: POST /api/v1/mcp (sin token)
  A-->>IA: 401 + WWW-Authenticate resource_metadata=…
  IA->>A: GET /.well-known/oauth-protected-resource/api/v1/mcp
  IA->>A: GET /.well-known/oauth-authorization-server
  IA->>A: POST /api/oauth/register (DCR)
  IA->>N: abre /api/oauth/authorize?…&code_challenge=…
  N->>A: GET /api/oauth/authorize
  A-->>N: 302 → /autorizar?req=<id> (petición en Redis, 10 min)
  N->>W: login si hace falta (/login?next=…)
  W->>A: POST /api/v1/oauth/requests/<id> { approve } (cookie de sesión)
  A-->>W: { redirectTo: redirect_uri?code=…&state=… }
  W->>IA: redirect con el código (un solo uso, 5 min)
  IA->>A: POST /api/oauth/token (code + code_verifier)
  A-->>IA: access_token mcp_… (1 h) + refresh_token mcr_… (30 días)
  IA->>A: POST /api/v1/mcp con Authorization: Bearer mcp_…
```

### Endpoints

| Ruta | Quién | Qué hace |
|---|---|---|
| `GET /.well-known/oauth-protected-resource/api/v1/mcp` | público | Metadatos del recurso (RFC 9728): `resource` y `authorization_servers`. |
| `GET /.well-known/oauth-authorization-server` | público | Metadatos del servidor de autorización (RFC 8414). |
| `POST /api/oauth/register` | público, 20/h por IP | Registro dinámico de clientes (RFC 7591). |
| `GET /api/oauth/authorize` | navegador, 100/15 min por IP | Valida cliente, `redirect_uri`, PKCE S256 y `resource`, y redirige a `/autorizar`. |
| `POST /api/oauth/token` | cliente, 50/15 min por IP | `authorization_code` y `refresh_token`. Va en `application/x-www-form-urlencoded`. |
| `POST /api/oauth/revoke` | cliente | Revoca el grant de un access o refresh (RFC 7009). |
| `GET` / `POST /api/v1/oauth/requests/:id` | sesión | La pantalla de consentimiento: ver la petición y aprobarla o denegarla. |
| `GET /api/v1/oauth/grants` · `DELETE /api/v1/oauth/grants/:id` | sesión | «Apps conectadas» en la página Tokens: listar y revocar. |
| `POST /api/v1/mcp` | Bearer OAuth, 300/min por app | Mensajes MCP, con cuerpos de unos 11 MB (un PNG/JPEG de 8 MB en base64); se leen solo después de autenticar. `GET` y `DELETE` → 405. |

Las rutas de OAuth van bajo `/api/oauth/` y no en la raíz porque `/register` es una ruta de la web. Solo los dos `/.well-known/oauth-*` tienen que estar en la raíz del dominio: Caddy los envía a la API.

## Permisos

El usuario elige en el consentimiento cuáles concede (nunca más de los pedidos). `displays:tokens` sale desmarcado; escribir dispositivos incluye leerlos. El cliente puede pedir menos; si no pide ninguno válido, se ofrecen todos. En la web, *IA* (`/conectar`) tiene la dirección, las instrucciones de cada app y las apps conectadas.

| Scope | Permite |
|---|---|
| `devices:read` | `list_devices`, `get_device`. |
| `devices:write` | `create_device`, `set_device_state`, `update_device_data`. |
| `displays:write` | Todas las de pantallas salvo crear tokens: `edit_template`, `get_display_state`, `set_display_constants`, `get_display_asset`: `list_displays`, `get_display`, `create_display`, `update_display`, `delete_display_template`, `send_display_command`, `list_display_events`; las de MetaDisplay 2 (`validate_template_v2`, `set_template_v2`, `upload_asset_v2`, `set_vars`, `send_event`, `preview_display`, `manage_webhooks`, `manage_actions`, `press_button`, `get_template_docs`, `set_template_docs`) y las 1.x (`get_display_template`, `set_display_template`, `update_display_data`, `upload_display_image`). |
| `displays:tokens` | `create_display_token`: crear tokens `display:connect` para tus pantallas. Opcional y desmarcado; no existe en los tokens `dmt_`. |
| cualquiera | `get_display_guide`, `get_display_contract`, `list_skills`, `get_skill`, sus prompts y recursos (son públicos). |

- El grant actúa como un **token sin ligar del usuario** (`kind: 'token'`, sin `deviceId` ni `displayId`). Las políticas de siempre (`canRead`, `canWrite`, `canAdminDisplay`) deciden con sus scopes.
- **Altas:** `canCreate` (`apps/api/src/modules/devices/domain/policy.ts`) deja crear a la sesión y a un token sin ligar con el scope de escritura. La REST no cambia: `POST /devices` y `POST /displays` siguen exigiendo sesión en la ruta. Solo el MCP llega al caso de uso con un token.
- **Qué puede borrar:** plantillas guardadas (`delete_display_template`, nunca la activa), imágenes (`delete_asset_v2`, `set_enabled`) y, con `edit_template`, partes de una plantilla. **No se exponen** borrar dispositivos o pantallas, revocar tokens, cambiar la visibilidad ni la telemetría.
- **Tokens:** la única excepción a «un token no crea tokens» es `create_display_token` (ver «Seguridad»).
- Los comandos a la pantalla son `display.refresh`, `display.brightness`, `display.info` y, en 2, `rotate`, `tz`, `reboot` y `clear`, igual que la REST; quedan auditados con el id del grant.

## Herramientas de cada día

Ocho herramientas cubren lo que un cliente quiere hacer con su pantalla, sin saber de plantillas ni de protocolos (`apps/api/src/mcp/simple.ts`). Valen igual para las pantallas propias y para las compartidas: todo pasa por la puerta de lo compartido (`c.sharing`), que mira el permiso del invitado en cada llamada. Piden `displays:write`.

| Herramienta | Qué hace |
|---|---|
| `instrucciones` | La guía corta (Markdown) de todo lo de abajo. |
| `mis_pantallas` | Sin `pantalla`: propias, compartidas e invitaciones. Con `pantalla`: escena activa, escenas guardadas, `vars`, eventos que escucha, permisos y actividad. |
| `poner_escena` | Cambia la escena: una guardada (`escena`), una de la biblioteca (`biblioteca`) o la de un enlace (`enlace`). En una ajena pide «plantillas». |
| `mandar_datos` | Combina `datos` en las vars. `reemplazar` solo en las propias. En una ajena pide «datos». |
| `mandar_evento` | Dispara un evento; con `datos` pide también «datos». |
| `compartir` | Dueño: ver, invitar, permisos, quitar, pausar, reanudar. Invitado: aceptar, salir. |
| `enlazar` | Enlaces entre 2 y 5 pantallas ([ENLACES.md](compartir-pantallas/ENLACES.md)). Al crear uno pone su escena en las pantallas propias. |
| `automatizar` | URL, curl, flujo de n8n e instrucciones para otra IA. **No crea ni devuelve tokens**: el token por pantalla se crea en la web y se ve una vez. |

`pantalla` es el `id` (uuid) que devuelve `mis_pantallas`; en las propias vale también el `md-…`. Las herramientas de abajo siguen igual y las instrucciones del servidor las presentan como avanzadas: diseñar escenas y configurar la placa.

## Herramientas avanzadas

Todas devuelven el JSON del caso de uso en `content[0].text`. Un error del dominio vuelve como **resultado con `isError: true`** y el cuerpo `{ error, message, issues }`, con los mismos códigos que la REST (`not_found`, `forbidden`, `conflict`, `invalid_template`…). Un argumento que no cumple el esquema vuelve como `isError` con el detalle de zod. En los dos casos la IA puede corregir y reintentar.

| Herramienta | Entrada | Devuelve |
|---|---|---|
| `list_devices` | — | `Device[]` |
| `get_device` | `{ id }` (uuid) | `Device` |
| `create_device` | `{ slug, name, type?, visibility?, description?, data? }` (`CreateDeviceInput`) | `Device` (409 `conflict` si el slug ya es tuyo) |
| `set_device_state` | `{ id, state }` | `Device` |
| `update_device_data` | `{ id, data }`, con merge superficial sobre `data` | `Device` |
| `list_displays` | — | `Display[]`, con `online` y `lastSeenAt` |
| `get_display` | `{ deviceId }` (`md-` + 12 hex) | `DisplayDetail`: plantilla activa (imágenes por referencia), plantillas guardadas, valores, `info` (ficha de la placa) y `lastSeenAt`. Añade `variables`: las que nombra la plantilla activa (`templateVariables`). |
| `get_display_template` | `{ deviceId, templateId? }` | La plantilla completa (la activa por defecto), de cualquier pantalla. En 1.x, con las imágenes por referencia. |
| `create_display` | `{ deviceId, name, protocol? = 2 }` | `Display`, con la plantilla `inicio`. `protocol: 1` solo para una placa con firmware 1.x. |
| `set_display_template` | `{ deviceId, template, activate? = true }` | Cualquier pantalla: el formato lo decide su protocolo. En 1.x, `DisplayDetail`; `activate: false` guarda sin activar (destino de `screen.<id>`) y las imágenes van por referencia. En 2, lo mismo que `set_template_v2` (siempre activa). |
| `update_display` | `{ deviceId, name?, activeTemplateId? }` (`PatchDisplayInput`) | `Display`. Renombra y/o activa una plantilla guardada (422 `template_not_found` si no existe). |
| `delete_display_template` | `{ deviceId, templateId }` | `{ ok: true }`. La activa → 409 `conflict`. Es la única herramienta destructiva (`destructiveHint`). |
| `update_display_data` | `{ deviceId, values, replace? = false }` | Cualquier pantalla. Merge por defecto; `replace: true` sustituye todos. 1.x: `DisplayValues` → `{ values }`. 2: lo mismo que `set_vars` → `{ vars }`. |
| `send_display_command` | **Brillo** y otros comandos: `{ deviceId, command }` (`display.refresh`, `display.brightness { percent 0–50 }` o `display.info`; en 2 también `{ op: 'rotate', rot }`, `{ op: 'tz', offset }`, `{ op: 'reboot' }`, `{ op: 'clear' }`) | `{ ok: true }`. Sin conexión → 409 `device_offline`. |
| `list_display_events` | `{ deviceId, limit? = 20 }` (1–200) | `DisplayEvent[]`: toques y botones, del más reciente al más antiguo. |
| `upload_display_image` | `{ deviceId, url? \| base64?, assetId?, width?, height?, fit? = 'contain', background?, frames? }` | Cualquier pantalla. 1.x: `width` y `height` obligatorios → `{ ref, element, bytes }` (ver «Imágenes por referencia»). 2: `assetId` obligatorio → el asset, como `upload_asset_v2`. |
| `get_display_guide` | `{ protocol?: 1 \| 2 }` (por defecto 2) | La guía para la IA, en Markdown (ver «Guía para la IA»). |
| `get_display_contract` | `{ part?: 'mdp2' \| 'template-schema' \| 'messages-schema' \| 'asyncapi' \| 'openapi' }` (por defecto `mdp2`) | El contrato 2 ([`metadisplay2/`](metadisplay2/README.md)); `asyncapi` y `openapi` son el 1.x, histórico. |

### MetaDisplay 2

`get_display` y `list_display_events` sirven para los dos protocolos. Las de abajo (terminadas en `_v2` y las demás) son solo para pantallas 2 (en una 1.x → 409 `protocol_mismatch`). Los errores de validación traen `issues: [{ path, code, message, hint }]`.

| Herramienta | Entrada | Devuelve |
|---|---|---|
| `validate_template_v2` | `{ deviceId, template }` | `{ ok, issues, stats? }`, sin guardar. |
| `set_template_v2` | `{ deviceId, template }` | Guarda, activa y avisa a la pantalla: `{ deviceId, activeTemplateId, rev, version, online, vars, templates, assets }`. |
| `upload_asset_v2` | `{ deviceId, assetId, url? \| base64?, w?, h?, fit? = 'contain', frames? = 1 }` | El asset. `url` pasa la misma guardia SSRF que `upload_display_image`; 10 subidas por minuto y usuario, compartidas con la REST. |
| `delete_asset_v2` | `{ deviceId, assetId }` | `{ ok: true }`. |
| `set_vars` | `{ deviceId, vars, replace? = false }` | `{ vars }`. `null` borra. Una lista declarada recibe un arreglo de números. |
| `edit_template` | `{ deviceId, ops, templateId? }`: JSON Patch (`add`, `replace`, `remove`, `move`); capas y elementos por `id` o índice; ≤200 ops | Valida el resultado entero y guarda todo o nada: `{ templateId, version, rev, active, online, layers }`. Editar una no activa no la activa; si otro la cambió a la vez → 409. |
| `get_display_state` | `{ deviceId }` | `{ online, state, at }`. Pide uno nuevo y espera hasta 2 s. |
| `set_display_constants` | `{ deviceId, constants }` (≤32; sustituye todas) | `{ constants }`. Se ven en `get_display`. |
| `get_display_asset` | `{ deviceId, assetId }` | **Imagen PNG** del asset (las pequeñas, ampliadas) y sus medidas. |
| `create_display_token` | `{ deviceId }` | `{ deviceId, tokenId, name, scopes: ['display:connect'], expiresAt: null, token }`. El `token` solo sale aquí. |
| `list_skills` · `get_skill` | `—` · `{ name }` | La lista · el Markdown de la skill. |
| `send_event` | `{ deviceId, name, v? }` | `{ ok: true }`. Sin conexión → `device_offline`. |
| `preview_display` | `{ deviceId, template?, vars?, t?, rot?, scale? = 2 }` | **Una imagen PNG** del renderizador de referencia, con los assets y vars de la pantalla. No guarda. 30 por minuto y usuario, compartidas con `POST /api/v1/displays/:id/preview` (misma entrada, `scale` 1 por defecto). No simula botones ni eventos; la hora sale en UTC. |
| `manage_actions` | `{ deviceId, actions?, test? }` | Acciones HTTP (MetaDisplay 2.4, ≤10): `{ on, name, method, url, query?, headers?, body?, auth, sign?, applyResponseVars?, enabled? }`. `on` = un `send` de la plantilla, `alert:<code>` o `alert:*`; huecos `{{data.x}}`, `{{name}}`, `{{display}}`, `{{ts}}`. `auth`: `none`, `bearer` o `header`; el `secret` se manda al guardar y nunca se devuelve (`hasSecret`; sin él en un PUT se conserva). Sin `actions`, la lista; con `test: id`, manda un evento de muestra y devuelve el resultado; con `actions`, sustituye la lista. Mismas guardias que los webhooks (HTTPS:443 público, sin redirecciones, 5 s, 4 KB, circuito). |
| `manage_webhooks` | `{ deviceId, hooks?: [{ event, url }] }` | Alias simple de `manage_actions`: sin `hooks`, la lista. Con `hooks`, la sustituye (≤5; el `secret` nuevo solo se ve aquí). No toca las demás acciones. |
| `press_button` | `{ deviceId, button? = 0, press: 'short' \| 'long' }` | Simula el botón físico. Solo firmware 2.4 (`unsupported_by_device`); sin conexión 409 `offline`; ≤10/s. |
| `get_template_docs` | `{ deviceId, templateId? }` | Sin `templateId`, el resumen derivado de la plantilla activa (vars con ejemplo, listas, eventos, botones, presets, brillo) y sus instrucciones. Con él, `{ templateId, instructions, updatedAt }`. |
| `set_template_docs` | `{ deviceId, instructions, templateId? }` | Guarda las instrucciones largas (Markdown ≤ 16 KB; `""` las borra) de la plantilla (por defecto, la activa). Nunca van a la placa. |

`set_template_v2`, `edit_template` y `set_display_template` devuelven además `prunedVars`: las variables que la plantilla nueva ya no declara se borran de la pantalla. `list_display_events` admite `kind: 'event' \| 'alert' \| 'all'` (2.4). `send_display_command` acepta `{ op: 'reset', mode: 'soft' }`; el formateo duro no está en el MCP, como tampoco desvincular o borrar pantallas.

**Skills.** [`metadisplay2/skills/`](metadisplay2/skills/) son guías en español por tema (estructura, capas y pixel-art, animaciones con botones, lógica, juegos, datos y eventos, flujo de trabajo). Salen como herramientas, como **prompts** MCP con el mismo nombre y como recursos `atekos://skill/<nombre>.md`. `apps/api/test/mcp-skills.test.ts` valida cada bloque JSON. Guía para personas: [`metadisplay2/GUIA.md`](metadisplay2/GUIA.md).

La plantilla, los valores y las variables entran como objetos libres, porque la misma herramienta sirve para los dos protocolos: los valida el caso de uso y un fallo devuelve `issues` con ruta y motivo, como la REST.

Recursos MCP, para los clientes que permiten adjuntarlos (por ejemplo, con `@` en Claude Code): las guías `atekos://guide/mdp2.md` y `atekos://guide/pantallas.md` (1.x), el contrato 2 en `atekos://contract/v2/{mdp2.md,fonts/FORMAT.md,template.schema.json,messages.schema.json}` y el 1.x en `atekos://contract/asyncapi.json` y `atekos://contract/openapi.json`.

### Imágenes por referencia

Una plantilla con imágenes ocupa cientos de KB de base64. Una IA no puede copiarlos de una respuesta a otra sin gastar contexto, y es fácil que los corrompa. Por eso el MCP las mueve **por referencia**:

- Referencia = `ref:` + los 16 primeros hex del SHA-256 del `data`.
- **Salida:** en todo lo que devuelve el MCP (`get_display`, `get_display_template`, `set_display_template`), el `data` de cada elemento `image`, en `elements` y en `animation.frames[].elements`, va sustituido por su referencia.
- **Entrada:** en `set_display_template`, un `data` que empieza por `ref:` se busca, en este orden, en las subidas recientes de esa pantalla y en las imágenes de todas sus plantillas guardadas, y se sustituye por la imagen (con su `encoding`). Si no aparece → `unknown_image_ref` con la ruta del elemento en `issues`. Un `data` en base64 normal sigue valiendo.
- Así, leer una plantilla, cambiarla y guardarla con `version` + 1 conserva sus imágenes sin que la IA vea un solo byte.

**`upload_display_image`** convierte un PNG o JPEG en un elemento `image`:

- Exactamente uno de `url` o `base64` (el archivo en base64, con o sin prefijo `data:`). Con `base64`, hasta los mismos 8 MB.
- Decodifica en el servidor con `pngjs` y `jpeg-js`, que son JS puro: la API sigue empaquetada en un solo `dist/main.js`. El origen puede ocupar hasta 8 MB y medir hasta 4096×4096 px; el tamaño de un PNG se comprueba en su cabecera antes de descomprimirlo.
- Redimensiona a `width`×`height` (lo que quepa en 172×320 o en 320×172) con promedio de área al reducir y bilineal al ampliar. Compone el alfa sobre `background` y respeta `fit`: `contain` (entera, con bandas), `cover` (llena y recorta el centro) o `fill` (estira).
- Codifica con `encodeImage` de shared (la más corta de `rgb565` y `rgb565-rle`) y guarda `{ encoding, data, w, h }` en Redis, en `dimg:{displayId}:{ref}`, durante 24 h. Las imágenes que ya están en una plantilla guardada no caducan, porque se resuelven desde la plantilla.
- Devuelve `{ ref, element: { type: 'image', x: 0, y: 0, w, h, encoding, data: ref }, bytes }`, y la IA lo coloca cambiando `x`/`y`.
- **`url`:**
  - Solo `https:`.
  - Se resuelve el DNS y se rechaza cualquier IP privada, de loopback, link-local (los metadatos de la nube incluidos), CGNAT, ULA, multicast o reservada, con `BlockList` de `node:net`. La comprobación va en el `lookup` de la propia conexión, así que un DNS que cambia entre medias no la esquiva; una IP literal se comprueba antes.
  - Como mucho 3 redirecciones, comprobando cada una; 10 s en total; `content-type` de imagen.
- Errores: `invalid_input`, `invalid_size`, `unsupported_image`, `image_too_large`, `fetch_failed` y `forbidden_url`.

Código: `apps/api/src/mcp/images.ts` y `fetch-image.ts`.

### Guía para la IA

Para que cualquier modelo (Claude, ChatGPT…) haga exactamente lo que pide el usuario, el servidor le da dos niveles de instrucciones:

1. **`instructions`** del servidor, que el cliente recibe al conectar:
   - el modelo mental: pantalla, plantillas guardadas y activa, y datos = variables = «parámetros»;
   - el flujo;
   - las reglas de oro: sube `version`, el lienzo según `rotation`, imágenes con `upload_display_image` y referencias, nunca inventar base64, textos en ASCII, cómo leer los errores;
   - que consulte la guía.
2. **`get_display_guide`** (y el recurso `atekos://guide/mdp2.md`): la guía corta de MetaDisplay 2 (formato, elementos, expresiones, reglas, ejemplo, recetas y errores comunes). Sale de una sola fuente, `apps/api/src/mcp/guide-v2.ts`, que toma elementos, funciones, verbos y límites de `@atekos/shared/v2`; el test valida y dibuja cada ejemplo. Con `protocol: 1` (recurso `atekos://guide/pantallas.md`), la guía histórica 1.x: una guía Markdown exhaustiva escrita para una IA, en `apps/api/src/mcp/guide.ts`. Cubre:
   - los conceptos, el lienzo y la rotación con coordenadas;
   - cada elemento con todos sus campos, rangos y un ejemplo;
   - la capa dinámica: `bind`, `binds` (con la tabla de propiedades ligables), `format`, `when` y el orden de evaluación de `render.ts`;
   - la animación, las acciones y sus eventos (`screen.<id>`, `data.refresh`, `data.set`), los botones físicos y la ficha de la placa;
   - las imágenes, los comandos, los eventos y los límites;
   - cada error con cómo corregirlo;
   - recetas paso a paso con el JSON exacto y una checklist antes de guardar.

Las medidas y los topes de la guía salen de las constantes de shared y del `DISPLAY_MAX_TEMPLATE_BYTES` del despliegue. `apps/api/test/mcp-guide.test.ts` valida con los esquemas cada plantilla y cada elemento de ejemplo de la guía, para que no se quede atrás si cambian.

### Flujo típico de una pantalla (MetaDisplay 2)

1. `get_display_guide` y `create_display { "deviceId": "md-34B7DA01ABCD", "name": "Salón" }` (o `list_displays` si ya existe).
2. Si hay imágenes: `upload_asset_v2 { "deviceId": "md-34B7DA01ABCD", "assetId": "logo", "url": "https://…/logo.png", "w": 64, "h": 64 }`.
3. `validate_template_v2` → corregir los `issues` → `preview_display` → `set_template_v2`.
4. `set_vars { "deviceId": "md-34B7DA01ABCD", "vars": { "ventas": 42 } }`.
5. La pantalla física necesita su token `display:connect`: el usuario lo crea en la web (Tokens) o pide `create_display_token`.

En una pantalla 1.x: `upload_display_image`, `set_display_template` (ejemplos en [`metadisplay/examples`](metadisplay/examples), imágenes por su `ref:`, subiendo `version`) y `update_display_data`. Formato: la guía 1.x, [`metadisplay/PLANTILLAS.md`](metadisplay/PLANTILLAS.md), [`metadisplay/DISENO.md`](metadisplay/DISENO.md) y [`metadisplay/CONTRATO.md`](metadisplay/CONTRATO.md).

## Conectar un cliente

Todos descubren OAuth solos a partir de la URL: no hay que copiar tokens para conectar el cliente.

**Claude Code**

```bash
claude mcp add --transport http --scope user atekos https://atekos.toxolinko.site/api/v1/mcp
```

Después, dentro de Claude Code: `/mcp` → `atekos` → *Authenticate*. Se abre el navegador con la pantalla «Autorizar a Claude Code». En dev, la URL es `http://localhost:8080/api/v1/mcp`.

**claude.ai y Claude Desktop**

*Ajustes → Conectores → Añadir conector personalizado*, con la URL de producción. Conecta desde los servidores de Anthropic, así que necesita la URL pública (con localhost no funciona).

**ChatGPT**

ChatGPT admite servidores MCP remotos como conectores personalizados. Las opciones exactas cambian según el plan y la versión, así que la ruta es orientativa:

1. Activa el **modo desarrollador** en los ajustes de ChatGPT (en las opciones avanzadas de conectores o apps).
2. En **Conectores / Apps**, crea un conector nuevo con la URL `https://atekos.toxolinko.site/api/v1/mcp` y autenticación **OAuth**.
3. ChatGPT descubre el servidor de autorización y se registra solo (DCR). Se abre la pantalla «Autorizar» de la web, donde apruebas con tu sesión.
4. En una conversación, activa el conector. Para que haga bien las pantallas, pídele que lea antes la guía (`get_display_guide`); las `instructions` del servidor ya se lo indican.

Como claude.ai, conecta desde los servidores de OpenAI: necesita la URL pública.

**Cursor** (`~/.cursor/mcp.json`)

```json
{ "mcpServers": { "atekos": { "url": "https://atekos.toxolinko.site/api/v1/mcp" } } }
```

Para **desconectar**, entra en la web → Tokens → «Apps conectadas (IA)» → *Revocar*. El efecto es inmediato: el siguiente mensaje del cliente recibe un 401.

## Configuración y despliegue

- **`PUBLIC_URL`** (env de la API): la URL pública sin barra final. Es el issuer de OAuth y la base de todas las URLs anunciadas. **Si falta, la API arranca sin OAuth ni MCP** y lo avisa en el log (así un despliegue sin la variable no tumba nada).
  - Dev: `compose.dev.yml` ya pone `http://localhost:8080`.
  - Prod con compose: `compose.prod.yml` pone `https://${DOMAIN}`.
  - **Coolify (imagen única):** añade `PUBLIC_URL=https://atekos.toxolinko.site` en las variables de entorno de la aplicación y vuelve a desplegar.
  - Solo se acepta `http` en `localhost` o `127.0.0.1`; en cualquier otro host tiene que ser `https`.
- **Caddy** (`infra/proxy/Caddyfile`, `Caddyfile.dev` e `infra/single/Caddyfile`):
  - Envía `/.well-known/oauth-*` a la API; `/api/*` ya iba.
  - Pone `X-Frame-Options: DENY` y `frame-ancestors 'none'` a la web para que nadie enmarque la pantalla de consentimiento.
  - En Coolify, el HTTPS lo sigue poniendo su proxy delante del `:8080`.
- **Base de datos:** la migración `0002` crea `oauth_clients` y `oauth_grants`; se aplica sola al arrancar. Las peticiones pendientes y los códigos viven en Redis (`oauth:req:*` y `oauth:code:*`) con TTL.

## Seguridad

- **PKCE S256 obligatorio.** El código es de un solo uso (GETDEL), dura 5 minutos y está ligado al cliente y al `redirect_uri`.
- **Tokens opacos:** `mcp_` es el access (1 h) y `mcr_` el refresh (30 días, se renueva en cada uso). En la BD solo se guarda su HMAC con `TOKEN_PEPPER`, como los tokens de API.
- **Rotación:** cada refresco emite un par nuevo e invalida el anterior en un solo `UPDATE`. Reusar un refresh ya rotado da `invalid_grant`.
  - Límite conocido: el reuso no revoca el grant entero (está marcado con `shortcut:` en `provider.ts`).
- **Audiencia:** si el cliente envía `resource` (RFC 8707) en `authorize`, `token` o `refresh`, tiene que ser la URL del MCP; si no, `invalid_target`. Los tokens OAuth **solo valen en `/api/v1/mcp`**: la REST los rechaza con 401. Al revés tampoco funciona: un `dmt_` no vale en el MCP.
- **Consentimiento:**
  - Pide la sesión web. La pantalla enseña el nombre del cliente, el host al que se volverá y los permisos.
  - La petición se consume al decidir.
  - `?next=` del login solo acepta rutas de la propia web (no `//host`), para que no haya open redirect.
  - El POST de la decisión pasa por el filtro CSRF de la API (solo JSON) y por la cookie `SameSite=Lax`.
- **Revocación inmediata:** cada mensaje MCP verifica el access contra PG por índice único, sin caché.
- **Límites:**
  - DCR, `authorize` y `token` tienen el rate limit por IP del SDK. La IP real llega por `X-Forwarded-For` desde Caddy (`trust proxy` = 1).
  - El MCP permite 300 mensajes por minuto por app conectada.
  - El cuerpo admite hasta `DISPLAY_MAX_TEMPLATE_BYTES` (1 MB por defecto), como `/api/v1/displays`; el resto de la API sigue en 32 KB.
- **`create_display_token`:** el alcance (`display:connect`) y la pantalla los fija el servidor; la herramienta no admite opciones. Exige un grant con `displays:write` (un token ligado o de dispositivo no vale), 10 por hora y usuario, sin caducidad (como la web por defecto), y queda auditado en `display_events` (`command.type = 'token.create'`, sin el secreto). Ese token solo sirve para `/ws/device`. Dos cosas a tener presentes: el secreto pasa por la conversación con la IA, y **revocar la app no revoca los tokens que creó** (se hace en Tokens).
- **`edit_template`:** las rutas rechazan `__proto__` y el resultado pasa por la misma validación que una plantilla completa.
- **`upload_display_image` con `url`:** guardia SSRF (solo https, IPs públicas comprobadas en la propia conexión, 3 redirecciones, 10 s, 8 MB). Las subidas viven 24 h en Redis, por pantalla.
- El `client_secret` de los clientes confidenciales se guarda en claro en `oauth_clients.info`, porque el SDK lo compara así. Por sí solo no da tokens: hace falta un código aprobado por el usuario y su verificador PKCE.

Fuera de alcance por ahora:
- Client ID Metadata Documents: DCR basta para Claude y Cursor.
- CORS en `/api/v1/mcp` para clientes que corren en el navegador.
- Limpiar los clientes DCR que nadie usa.

## Probar a mano

```bash
B=http://localhost:8080
curl -s $B/.well-known/oauth-authorization-server | jq
curl -si -X POST $B/api/v1/mcp -H 'content-type: application/json' -d '{}' | grep -i www-authenticate
curl -s -X POST $B/api/oauth/register -H 'content-type: application/json' \
  -d '{"client_name":"curl","redirect_uris":["http://localhost:9999/cb"],"token_endpoint_auth_method":"none"}' | jq
```

Con un token ya emitido (por ejemplo, el de Claude Code):

```bash
curl -s -X POST $B/api/v1/mcp -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_devices","arguments":{}}}' | jq
```

El [MCP Inspector](https://github.com/modelcontextprotocol/inspector) (`npx @modelcontextprotocol/inspector`) también sirve. Se elige el transporte *Streamable HTTP* con la URL del MCP y hace el flujo OAuth completo.

Tests: `apps/api/test/oauth.test.ts` (servidor de autorización), `apps/api/test/mcp.test.ts` (herramientas y recursos con el cliente del SDK, incluido el recorrido MetaDisplay 2), `apps/api/test/mcp-images.test.ts` (redimensionado, referencias y guardia SSRF), `apps/api/test/mcp-skills.test.ts` (los ejemplos de las skills) y `apps/api/test/mcp-guide.test.ts` (los ejemplos de las guías).
