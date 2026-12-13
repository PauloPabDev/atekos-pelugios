# MetaDisplay 2 (MDP2)

**Para usarlo: [`GUIA.md`](GUIA.md).**

La fuente del **contrato** es `MetaDisplay-C6/protocol-v2` (proyecto del firmware): los ficheros de la tabla son copias, no se editan en este repo, se vuelven a copiar. `GUIA.md` y `skills/` (las skills del MCP; `test/mcp-skills.test.ts` valida cada ejemplo) sí se escriben aquí.

| Fichero | Origen |
|---|---|
| `CONTRATO.md` | `protocol-v2/CONTRATO.md` (se sirve como `GET /api/v1/contract/v2/mdp2.md`) |
| `fonts/FORMAT.md` | `protocol-v2/fonts/FORMAT.md` (`GET /api/v1/contract/v2/fonts/FORMAT.md`) |
| `generado/*.schema.json` | `pnpm contract`, desde los esquemas zod de [`packages/shared/src/v2`](../../packages/shared/src/v2/schemas.ts) |

Los enlaces de `CONTRATO.md` a `SERVIDOR.md`, `FIRMWARE.md`, `DECISIONES.md` y `conformance/` apuntan a ficheros que solo están en el origen.

El JSON Schema describe la estructura; las reglas de cada valor (rango o expresión) van en `description`, y lo semántico (expresiones, referencias, topes) solo lo comprueba `validate_template_v2` / `POST /api/v1/displays/:id/validate`.

El contrato 1.x sigue en [`../metadisplay`](../metadisplay/README.md) como histórico.
