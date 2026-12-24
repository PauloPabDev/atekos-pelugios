// La visita de tres pasos para quien acaba de recibir una pantalla. Se puede saltar y no vuelve.
import { useState } from 'react'
import { Bandeja } from './Bandeja'

const KEY = 'atekos-guia'

export const startGuide = () => {
	try {
		localStorage.setItem(KEY, '1')
	} catch {
		// sin almacenamiento no hay visita
	}
}
const pending = () => {
	try {
		return localStorage.getItem(KEY) === '1'
	} catch {
		return false
	}
}

export function Guia({ templates }: { templates: boolean }) {
	const [step, setStep] = useState(() => (pending() ? 1 : 0))
	const steps = [
		'Arriba ves lo mismo que muestra tu pantalla.',
		'Las palabras resaltadas se tocan y cambian. Prueba una.',
		...(templates ? ['¿Quieres que muestre otra cosa? Está en Plantillas.'] : []),
	]
	const end = () => {
		try {
			localStorage.removeItem(KEY)
		} catch {
			// ya se ha visto en esta visita
		}
		setStep(0)
	}
	if (!step) return null
	const last = step >= steps.length
	return (
		<Bandeja title={`Visita guiada: ${step} de ${steps.length}`} close="Saltar" onClose={end}>
			<p className="media mb-4" role="status">
				{steps[step - 1]}
			</p>
			<button type="button" className="btn btn-primary" onClick={() => (last ? end() : setStep(step + 1))}>
				{last ? 'Empezar' : 'Seguir'}
			</button>
		</Bandeja>
	)
}
