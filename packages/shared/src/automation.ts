// «Automatizar» una pantalla: lo que la web muestra al crear un token por pantalla y lo que da el MCP.
// El token solo va en el curl, y solo si la web lo pasa (se ve una vez). Ni el flujo de n8n ni las instrucciones
// para la IA lo llevan: n8n lo guarda en una credencial y a la IA se le pide que lo lea de una variable de entorno.

export type AutomationTarget = {
	/** La URL pública del servidor, sin barra final, p. ej. https://atekos.example.com */
	baseUrl: string
	/** El md-… si es tuya; el id (uuid) si es compartida. */
	display: string
	name: string
	/** Variables que la escena activa usa, con un valor de ejemplo. */
	vars: Record<string, unknown>
	/** Eventos que la escena escucha (reglas on: event). */
	events: string[]
}

export type AutomationKit = {
	varsUrl: string
	eventsUrl: string
	curl: string
	curlEvent: string | null
	n8nCredential: { type: 'Header Auth'; name: string; header: 'Authorization'; value: string }
	n8nFlow: Record<string, unknown>
	aiPrompt: string
}

export const TOKEN_PLACEHOLDER = '$ATEKOS_TOKEN'

const sample = (vars: Record<string, unknown>) => (Object.keys(vars).length ? vars : { mensaje: 'Hola desde n8n' })

export function automationKit(t: AutomationTarget, token?: string): AutomationKit {
	const base = `${t.baseUrl.replace(/\/+$/, '')}/api/v1/displays/${t.display}`
	const varsUrl = `${base}/vars`
	const eventsUrl = `${base}/events`
	const body = sample(t.vars)
	const auth = `Authorization: Bearer ${token ?? TOKEN_PLACEHOLDER}`
	const json = (v: unknown) => JSON.stringify(v).replaceAll("'", "'\\''")
	const curl = `curl -X PATCH '${varsUrl}' \\\n  -H '${auth}' \\\n  -H 'Content-Type: application/json' \\\n  -d '${json(body)}'`
	const event = t.events[0]
	const curlEvent = event
		? `curl -X POST '${eventsUrl}' \\\n  -H '${auth}' \\\n  -H 'Content-Type: application/json' \\\n  -d '${json({ name: event })}'`
		: null
	const credential = `Atekos · ${t.name}`.slice(0, 60)

	const n8nFlow = {
		name: `Atekos · ${t.name}`,
		nodes: [
			{
				parameters: {},
				id: 'a1b2c3d4-0000-4000-8000-000000000001',
				name: 'Al probar',
				type: 'n8n-nodes-base.manualTrigger',
				typeVersion: 1,
				position: [0, 0],
			},
			{
				parameters: {
					method: 'PATCH',
					url: varsUrl,
					authentication: 'genericCredentialType',
					genericAuthType: 'httpHeaderAuth',
					sendBody: true,
					specifyBody: 'json',
					jsonBody: JSON.stringify(body, null, 2),
					options: {},
				},
				id: 'a1b2c3d4-0000-4000-8000-000000000002',
				name: 'Mandar a la pantalla',
				type: 'n8n-nodes-base.httpRequest',
				typeVersion: 4.2,
				position: [240, 0],
				credentials: { httpHeaderAuth: { name: credential } },
			},
		],
		connections: { 'Al probar': { main: [[{ node: 'Mandar a la pantalla', type: 'main', index: 0 }]] } },
		settings: {},
	}

	const lines = [
		`Quiero que mandes datos a mi pantalla Atekos «${t.name}».`,
		'',
		`- Datos: PATCH ${varsUrl} con un JSON. Solo se cambian las claves que mandes.`,
		`- Variables que usa la escena: ${Object.keys(t.vars).join(', ') || '(ninguna declarada; prueba con «mensaje»)'}.`,
		event ? `- Eventos: POST ${eventsUrl} con {"name": "…"}. Escucha: ${t.events.join(', ')}.` : null,
		`- Autenticación: cabecera Authorization: Bearer seguida del token, que está en la variable de entorno ATEKOS_TOKEN.`,
		'',
		'No me pidas el token ni lo escribas en el chat, en el código ni en un archivo: léelo siempre de ATEKOS_TOKEN.',
		'Un 401 es que el token está revocado; un 403, que no tiene permiso para eso; un 404, que la pantalla ya no está a su alcance.',
	]
	return {
		varsUrl,
		eventsUrl,
		curl,
		curlEvent,
		n8nCredential: { type: 'Header Auth', name: credential, header: 'Authorization', value: 'Bearer <tu token>' },
		n8nFlow,
		aiPrompt: lines.filter((l) => l !== null).join('\n'),
	}
}

/** Las variables (con su valor inicial) y los eventos que escucha una escena 2. */
export function sceneInputs(template: { vars?: Record<string, unknown>; rules?: unknown[] }) {
	const vars = { ...template.vars }
	const events = [
		...new Set(
			(template.rules ?? []).flatMap((r) => {
				const rule = r as { on?: string; name?: string }
				return rule.on === 'event' && typeof rule.name === 'string' ? [rule.name] : []
			}),
		),
	]
	return { vars, events }
}
