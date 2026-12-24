import { useEffect, useRef, type CSSProperties } from 'react'
import { useQuery } from '@tanstack/react-query'
import { createEngine, type AssetInput, type ServerVars, type TemplateV2 } from '@atekos/shared/v2'
import * as api from '../../api'
import { SectionTabs } from '../../components/SectionTabs'
import { paintFrame } from '../display/EnginePreview'

// Fuera de una pantalla, `$id` y `$uid` no son de nadie
export const NO_DEVICE = 'md-000000000000'

// retryOnMount: sin cuenta, volver a pedirla en cada montaje dejaría la galería pública cargando sin fin
export const useMeQuery = () => useQuery({ queryKey: ['me'], queryFn: api.me, retry: false, retryOnMount: false })
export const useMe = () => useMeQuery().data

export function CommunityTabs() {
	const me = useMe()
	return (
		<SectionTabs
			label="Plantillas"
			tabs={[
				...(me ? [{ to: '/plantillas', label: 'Mi biblioteca', end: true }] : []),
				{ to: '/galeria', label: 'Galería' },
				...(me?.admin ? [{ to: '/plaza', label: 'Plaza' }] : []),
			]}
		/>
	)
}

// La plantilla animada en una miniatura: solo corre mientras se ve
export function Thumb({
	template,
	assets,
	vars,
	label,
}: {
	template: TemplateV2
	assets?: Record<string, AssetInput> | undefined
	/** los datos de la pantalla, para que la miniatura enseñe lo que enseña la placa */
	vars?: ServerVars | undefined
	label: string
}) {
	const canvas = useRef<HTMLCanvasElement>(null)
	useEffect(() => {
		const el = canvas.current!
		let engine: ReturnType<typeof createEngine>
		try {
			engine = createEngine(template, {
				assets: assets ?? {},
				now: Date.now() / 1000,
				tzOffset: -new Date().getTimezoneOffset() * 60,
				rnd: Math.random,
				deviceId: NO_DEVICE,
			})
			if (vars) engine.setVars('replace', vars)
			engine.advance(100)
			paintFrame(el, engine)
		} catch {
			return // una plantilla que el motor no entiende deja la miniatura en negro
		}
		if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !window.IntersectionObserver) return
		let timer: ReturnType<typeof setInterval> | undefined
		const seen = new IntersectionObserver(([entry]) => {
			clearInterval(timer)
			if (entry?.isIntersecting)
				timer = setInterval(() => {
					engine.advance(100)
					paintFrame(el, engine)
				}, 100)
		})
		seen.observe(el)
		return () => {
			clearInterval(timer)
			seen.disconnect()
		}
	}, [template, assets, vars])

	const wide = [90, 270].includes(Number(template.screen?.rot))
	return (
		<span
			className={wide ? 'pantalla' : 'pantalla de-pie'}
			style={{ '--ancho': wide ? '200px' : '108px' } as CSSProperties}
		>
			<span className="marco">
				<canvas ref={canvas} role="img" aria-label={label} />
			</span>
			<span className="pata" aria-hidden="true" />
		</span>
	)
}
