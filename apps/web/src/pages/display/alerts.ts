// Cómo se llama cada aviso en lenguaje llano (SPEC-2.4 §5.1: los de sistema los genera la placa; el resto, la plantilla)
const SYSTEM: Record<string, string> = {
	low_signal: 'Señal WiFi débil',
	signal_ok: 'Señal WiFi recuperada',
	low_memory: 'Memoria baja en la pantalla',
	storage_full: 'Almacenamiento casi lleno',
	template_error: 'La plantilla dio un error',
	template_dropped: 'La pantalla descartó la plantilla',
	reconnected: 'La pantalla volvió a conectarse',
}

export const alertTitle = (code: string) =>
	SYSTEM[code] ?? code.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

export type Level = 'info' | 'warn' | 'error'
export const LEVEL_LABEL: Record<Level, string> = { info: 'Aviso', warn: 'Atención', error: 'Problema' }
// Borde y fondo por nivel (los tokens semánticos de la web)
export const LEVEL_CLASS: Record<Level, string> = {
	info: 'border-line bg-surface',
	warn: 'border-warning-line bg-warning-soft',
	error: 'border-danger-line bg-danger-soft',
}
export const LEVEL_BADGE: Record<Level, string> = { info: 'badge', warn: 'badge badge-warning', error: 'badge badge-danger' }
