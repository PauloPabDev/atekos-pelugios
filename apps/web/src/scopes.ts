import type { Scope } from '@atekos/shared'

// Lo que concede cada scope, en claro (consentimiento OAuth y alta de tokens); Record obliga a cubrir SCOPES entero
export const SCOPE_TEXT: Record<Scope, string> = {
	'devices:read': 'Ver tus dispositivos',
	'devices:write': 'Crear dispositivos y cambiar su estado y sus datos',
	'telemetry:write': 'Enviar lecturas de sensores',
	'display:connect': 'Conectar una pantalla MetaDisplay (va dentro de la pantalla)',
	'displays:write': 'Crear y administrar tus pantallas (plantillas y datos)',
	'displays:tokens': 'Crear tokens de conexión para tus pantallas (el token queda escrito en la conversación)',
	'display:vars': 'Mandar datos a las pantallas elegidas (propias o compartidas contigo)',
	'display:events': 'Mandar eventos a las pantallas elegidas (propias o compartidas contigo)',
}
