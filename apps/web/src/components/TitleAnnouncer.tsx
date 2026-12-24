import { useEffect, useState } from 'react'

// En una web de una sola página, cambiar de página no dice nada al lector de pantalla: se anuncia el título nuevo
export function TitleAnnouncer() {
	const [title, setTitle] = useState('')
	useEffect(() => {
		const seen = new MutationObserver(() => setTitle(document.title))
		seen.observe(document.head, { childList: true, subtree: true, characterData: true })
		return () => seen.disconnect()
	}, [])
	return (
		<p aria-live="polite" className="sr-only">
			{title}
		</p>
	)
}
