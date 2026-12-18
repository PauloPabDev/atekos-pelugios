import type { LinkKind } from '@atekos/shared'

// Cómo se llama y qué hace cada tipo de enlace, en palabras del cliente
export const LINK_LABELS: Record<LinkKind, { label: string; desc: string }> = {
	mensaje: { label: 'Mensaje', desc: 'El botón manda un texto a las demás.' },
	latido: { label: 'Latido', desc: 'Al pulsar, un corazón late en las demás.' },
	pelota: { label: 'Pelota', desc: 'Una pelota que pasa de pantalla en pantalla.' },
	chat: { label: 'Chat', desc: 'Las cuatro últimas líneas, en todas. Necesita «Cambiar datos».' },
	sincronizar: { label: 'Sincronizar', desc: 'Lo que cambia en una, cambia en las demás. Necesita «Cambiar datos».' },
}
