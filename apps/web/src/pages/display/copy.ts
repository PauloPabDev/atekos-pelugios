import { useToast } from '../../components/Toasts'

/** `const copy = useCopy(); copy(texto, 'el comando')` → lo copia y avisa con un toast */
export function useCopy() {
	const toast = useToast()
	return async (text: string, what: string) => {
		try {
			await navigator.clipboard.writeText(text)
			toast({ kind: 'success', text: `Copiado ${what}.` })
		} catch {
			// navigator.clipboard no existe fuera de HTTPS/localhost (p. ej. el móvil por la IP de la red local)
			toast({ kind: 'error', text: 'No se pudo copiar: selecciónalo y cópialo a mano.' })
		}
	}
}

const api = (deviceId: string) => `${window.location.origin}/api/v1/displays/${encodeURIComponent(deviceId)}`

/** curl y herramienta de la IA (MCP) para mandar unas variables */
export function varsExample(deviceId: string, vars: Record<string, unknown>) {
	return {
		curl: `curl -X PATCH '${api(deviceId)}/vars' -H 'Authorization: Bearer <tu clave de acceso>' -H 'Content-Type: application/json' -d '${JSON.stringify(vars)}'`,
		mcp: `set_vars ${JSON.stringify({ deviceId, vars })}`,
	}
}
