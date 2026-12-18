# Pantallas compartidas — plan

Estado: **implementado** (fases 1 a 4). Sin probar todavía con dos placas reales.

Dónde está: `apps/api/src/modules/sharing/`, `apps/web/src/pages/sharing/`, plantilla `examples-v2/chat.json`.

Cambios respecto al plan:

- En lugar de `findShared` en los casos de uso hay un solo servicio (`sharing.ts`) con rutas propias `/shared/…`,
  que comprueba el permiso y actúa en nombre del dueño. Las rutas del dueño no se tocaron.
- No hay `accepted_at`: la aceptación queda en la actividad.
- La actividad anota lo que el dueño hace por la web y la API, **no lo que hace por MCP**.
- Se puede bloquear; **reportar a una persona** no está hecho.
- `$visita` (opcional) no está hecho: la plantilla de chat muestra el autor en cada línea.
- Del chat: 4 líneas en `chat1`…`chat4` (200 bytes cada una) y el evento `mensaje`; 10 salas propias como máximo.

## Objetivo

Que una pantalla tenga un dueño y otras personas invitadas que puedan verla y, si el dueño quiere, modificarla,
con un control siempre visible de quién puede qué y quién hizo qué. El caso que lo motiva: dos personas con dos
pantallas que chatean, ven cómo está la pantalla de la otra y pueden cambiarla.

## Lo que hay hoy (verificado en el código)

- Cada pantalla tiene un solo `ownerId`. `canAdminDisplay` (`displays/domain/policy.ts`) exige ser el dueño.
- Todos los casos de uso entran por `findAdmin` / `findV2` (`displays/application/access.ts`): es el único punto
  que hay que ampliar.
- El registro de actividad guarda quién actuó **solo en los comandos** (`appendCommand`). Los cambios de variables y
  de plantilla no dejan autor: para el control visible hay que registrarlos.
- La web ya refresca la pantalla cada 3 s y dibuja la plantilla en el navegador, así que la vista de «la pantalla del
  otro» no necesita nada nuevo en la placa ni en el firmware.

## Cómo lo resuelven otros

Google Home separa administradores y miembros, con permisos que el administrador activa o quita
([ayuda](https://support.google.com/googlehome/answer/9155535)). Apple Home tiene residentes e invitados con acceso
reducido y la invitación exige cuenta ([ayuda](https://support.apple.com/en-lamr/102386)). De ahí: invitación a una
cuenta (no un enlace anónimo), permisos por persona y revocación que corte **todas** las vías de acceso.

## Modelo

Tabla `display_members`: `display_id`, `user_id`, `status` (`invited` | `active`), `permissions` (arreglo),
`created_at`, `accepted_at`. Clave primaria `(display_id, user_id)`. Borrar la pantalla o la cuenta la limpia en
cascada. El dueño no está en la tabla: sigue siendo `displays.owner_id`.

| Permiso | Deja hacer | Dueño | Invitado |
|---|---|---|---|
| `ver` | Vista en vivo, estado, variables, historial de la plantilla | sí | siempre |
| `mensajes` | Enviar eventos (`send_event`) | sí | opcional |
| `datos` | Cambiar variables | sí | opcional |
| `plantillas` | Elegir la plantilla activa entre las guardadas y enviar una desde su biblioteca | sí | opcional |
| — | Borrar, renombrar, tokens, webhooks, constantes, brillo, giro, reinicio, invitar | sí | **nunca** |

Reglas:

1. **Denegado por defecto.** Los casos de uso siguen siendo solo del dueño; se abren uno a uno con
   `findShared(actor, hardwareId, permiso)`. Una ruta nueva nace privada.
2. **Sesión o token por pantalla.** Los tokens de dispositivo, de API generales y MCP del invitado no alcanzan
   la pantalla ajena. La excepción es el **token por pantalla** (`display:vars`, `display:events`, con
   `displayIds`): lo crea cada persona desde su sesión, para pantallas propias o compartidas con ella, y solo
   sirve para `PATCH /displays/:deviceId/vars` (y `/data`) y `POST /displays/:deviceId/events`. En una pantalla
   ajena pasa por la misma puerta que la sesión (`gate`): invitado activo, sin pausa y con el permiso (`datos`
   para variables, `mensajes` para eventos; un evento con `v` pide también `display:vars`). Un invitado nunca
   reemplaza (`PUT`): solo combina. Lo que hace queda en la actividad con su nombre.
3. **Revocación inmediata**: se comprueba en cada petición, sin caché.
4. Las cuotas y los webhooks siguen siendo del dueño.
5. El invitado ve las variables. Al invitar se avisa: «verá los datos que muestra esta pantalla».

## Invitar

Por nombre de usuario (no hace falta correo, que hoy no existe). La invitación aparece en el panel del invitado, que
la acepta o la rechaza. Sin aceptar no ve nada. Límite de invitaciones por hora y botón de bloquear a una persona.

## Control visible

- **Dueño**, en la pantalla: distintivo «Compartida con N»; pestaña «Personas» con cada invitado, sus permisos como
  interruptores, «Quitar» y «Pausar todo».
- **Invitado**: la pantalla aparece en «Compartidas conmigo» con «de *usuario* · puedes: ver, mensajes», y «Salir».
- **Actividad** (los dos la ven): quién, qué y cuándo, incluidos los cambios de variables y de plantilla.
- **En la placa** (opcional, fase 4): una variable `$visita` para que una plantilla muestre quién escribió.

## Las dos personas que chatean

Se cubre con dos piezas, porque «mandar un mensaje» y «cambiar la pantalla del otro» son permisos distintos:

1. **Vincular**: una sola acción que propone la invitación cruzada (yo te invito a la mía y tú a la tuya). Cada quien
   elige sus permisos al aceptar. Los dos ven las dos pantallas lado a lado.
2. **Sala** (la aplicación de chat): enlaza dos o más pantallas. Un mensaje se guarda una vez y el servidor lo
   escribe en una lista de variables de cada pantalla y dispara el evento `mensaje`. Entrar a una sala no da permiso
   para tocar la pantalla de nadie. Se publica una plantilla «chat» en la galería que usa esas variables.

Lo que se ve de la pantalla ajena es una **simulación** hecha con su plantilla y sus datos. El estado interno de la
placa (animaciones, récords) puede diferir; el estado real se pide a la placa como hoy en «Control».

## Fases

| Fase | Entrega | Comprobación |
|---|---|---|
| 1 | Invitar, aceptar, ver en solo lectura, quitar, registro de actividad | Un invitado revocado recibe 404 en todas las rutas |
| 2 | Permisos `mensajes`, `datos`, `plantillas` e interruptores | Matriz permiso × ruta en una prueba |
| 3 | Vincular y vista lado a lado | Dos cuentas, dos pantallas |
| 4 | Salas de chat y plantilla «chat» | Mensaje entre dos placas reales |

## Riesgos

- Un fallo de permisos expone datos ajenos: por eso la regla 1 y la matriz de pruebas.
- Acoso por invitaciones o mensajes: límites, bloquear y reportar.
- Dos personas cambiando variables a la vez: gana la última; el registro muestra quién.

## Decisiones (validadas)

1. Un invitado con `plantillas` elige entre las de la pantalla y envía de su biblioteca, sin pisar las del dueño.
2. Máximo 5 invitados por pantalla.
3. Los mensajes de sala y la actividad se guardan 30 días.
