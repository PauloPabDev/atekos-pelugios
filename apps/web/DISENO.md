# Diseño de la web: «Paulo»

Design system: https://claude.ai/artifact/C1XMn4UipoWor2Nho41z3k · Orden de la información: https://claude.ai/artifact/F2jqAchsbyadJL13SpxkP2

- Colores: mostaza `#D9A21B`, blanco `#FFFDF7`, esmeralda `#0A5C42`, negro `#141414`; rojo y azul solo para estados. Sin degradados ni sombras suaves (`src/index.css`).
- El sistema no define tema oscuro: aquí el fondo es el negro y la marca pasa a mostaza.
- Schibsted Grotesk en títulos, Red Hat Mono en textos (servidas desde `src/assets`). Radios 4 y 8. Objetivos de 44 px.
- Botón principal en esmeralda con sombra dura; botones en etiqueta (mayúsculas).
- Una sola ola: la franja de arriba. La mostaza en bloque solo en la portada y la visita guiada.
- Sin tarjetas, sin animaciones ni transiciones de adorno. Iconos Lucide 1.5 (`src/ui/Icono.tsx`), siempre con palabra.
- Navegación: Mis pantallas → una pantalla (Variables · Eventos · Compartir · Más) → Cambiar plantilla. Sin barra inferior.
- Piezas compartidas en `src/ui/` (pantalla, pestañas, hoja, estado, permisos, visita guiada).

Lo que sigue es la ronda 2.4: vale lo que aprendimos y los principios; la navegación y el sistema visual ya son los de arriba.

---

# Diseño de la web (ronda 2.4)

Para quien usa la app, no para quien la programa. Esta guía es la que sigue el código.

## Qué aprendimos de otros productos
- **TRMNL, Awtrix/Ulanzi, Home Assistant**: el alta es técnica (portal del dispositivo, IP, MQTT, un «Friendly ID» que se teclea). Quien no es técnico se pierde justo ahí; los tutoriales de terceros acaban poniendo un QR en la propia pantalla. **Decisión**: la placa enseña los QR y la web solo recibe el último (`/v/:code`); nada de teclear identificadores.
- **Apple Home / Matter**: escaneas, nombras, listo; si falla, hay una vía alternativa visible («Más opciones», código a mano) y el estado «No responde» es honesto en vez de fingir. **Decisión**: vía secundaria plegada («Tengo un token / servidor propio») y estados que dicen la verdad.
- **Hue, Sonos**: la lista es de **tarjetas grandes con estado**, no de tablas; lo vacío invita a empezar («Añade tu primera luz») con pasos, no con un formulario.
- Estados de conexión: «En línea» / «Sin conexión · hace 3 min» / «Reconectando…» (cuando el que falla es nuestro propio enlace); nunca «conectada» sin dato fresco.

## Principios
1. **Pantallas es el centro.** Se abre ahí; todo lo demás cuelga de ahí.
2. **Tiempo real por defecto**: conexiones y desconexiones se ven al instante (SSE) y avisan con un toast discreto.
3. **Cero jerga**: sin «protocolo», «hardwareId», «WSS», «webhook». Un error dice qué hacer, no el código.
4. **Un paso a la vez**: una acción principal por pantalla; lo avanzado, plegado.
5. **Honesto**: sin enlace con el servidor, la web lo dice y no pinta estados que no puede confirmar.
6. **Accesible**: foco visible, contraste AA en claro y oscuro, objetivos de 44 px, `prefers-reduced-motion`, etiquetas en todo.

## Navegación
| Sección | Ruta | Contiene |
|---|---|---|
| **Pantallas** (inicio) | `/` → `/displays` | tarjetas en vivo · `/anadir` (ayuda) · `/v/:code` (vincular) · `/displays/:deviceId/*` (detalle, Web B) · `/compartidas` · `/salas` |
| **Plantillas** | `/plantillas` | mi biblioteca · `/galeria` · `/plaza` (admin) |
| **Conectar IA** | `/conectar` | IAs conectadas · `/tokens` (claves de acceso) · `/autorizar` |
| **Cuenta** | `/cuenta` | perfil, tema, salir, `/contrato` |

Ocultas de la navegación, vivas por URL: `/devices` (dispositivos domóticos) y `/programas` (horarios).

## Vocabulario
pantalla · plantilla (lo que dibuja) · datos (lo que cambia) · acciones (lo que pasa al pulsar o al llegar un aviso) · vincular · IA · clave de acceso (token, solo en la vía avanzada). Evitar: protocolo, hardwareId, deviceId, WSS, webhook, MCP (sale una vez, entre paréntesis, para quien lo busque).

## Sistema visual
Tailwind 4 con los tokens semánticos de siempre (`canvas`, `surface`, `line`, `fg…`, `brand`, `success`…), ahora redefinidos también para **modo oscuro** (automático, y elegible en Cuenta). Móvil primero: cabecera de 56 px arriba y 4 pestañas abajo; en escritorio, barra lateral. Tarjetas con borde de 1 px y esquinas de 12 px; el verde solo significa «en línea»; el ámbar, «reconectando/aviso». Las miniaturas de pantalla van sobre fondo oscuro fijo (así se ven en la placa).

## Enganche para el detalle (Web B)
`/displays/:deviceId` lo pinta `DisplayLayout` dentro de `<main>` (ancho máx. 5xl; `wide` en el editor). `EntityHeader` es sticky bajo la cabecera de 56 px. Para estado en vivo usar `useLiveDisplay(key)`, `<ConnectionBadge>` y `useLiveEvents(...)`; para avisos, `useToast()`.
