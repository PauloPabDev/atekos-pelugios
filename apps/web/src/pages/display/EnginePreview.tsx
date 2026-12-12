import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { createEngine, toRGBA, type Engine, type Scalar, type TemplateV2 } from '@atekos/shared/v2'
import * as api from '../../api'
import { Problems } from '../../components/Problems'

const NO_ASSETS = {}

// La plantilla (ya validada) corriendo en el navegador con el motor de referencia. BOOT solo actúa aquí.
export function EnginePreview({
	deviceId,
	template,
	vars,
	assets,
}: {
	deviceId: string
	template: TemplateV2
	vars: Record<string, Scalar>
	assets: api.AssetMeta[]
}) {
	const canvas = useRef<HTMLCanvasElement>(null)
	const engine = useRef<Engine>(null)
	const images = useQuery({
		queryKey: ['display-asset-data', deviceId, assets.map((a) => `${a.id}:${a.hash}`)],
		queryFn: async () =>
			Object.fromEntries(await Promise.all(assets.map(async (a) => [a.id, await api.loadAsset(deviceId, a)] as const))),
		enabled: assets.length > 0,
		staleTime: Infinity,
	})
	const loaded = images.data ?? NO_ASSETS

	const paint = () => {
		const el = canvas.current
		const ctx = el?.getContext('2d')
		if (!el || !ctx || !engine.current) return
		const { w, h, pixels } = engine.current.render()
		if (el.width !== w || el.height !== h) Object.assign(el, { width: w, height: h })
		const img = ctx.createImageData(w, h)
		img.data.set(toRGBA(pixels))
		ctx.putImageData(img, 0, 0)
	}

	useEffect(() => {
		engine.current = createEngine(template, {
			assets: loaded,
			now: Date.now() / 1000,
			tzOffset: -new Date().getTimezoneOffset() * 60,
			rnd: Math.random,
		})
		let last = performance.now()
		const timer = setInterval(
			() => {
				const step = Math.floor(performance.now() - last)
				last += step
				engine.current!.advance(step)
				paint()
			},
			1000 / (template.screen?.fps ?? 20),
		)
		return () => clearInterval(timer)
	}, [template, loaded])

	// Después del de arriba: un motor recién creado también recibe las variables
	useEffect(() => {
		engine.current!.setVars('replace', vars)
		paint()
	}, [vars, template, loaded])

	const press = (long: boolean) => {
		const e = engine.current!
		e.button(0, 'down')
		if (long) e.advance(700)
		e.button(0, 'up')
		paint()
	}

	return (
		<div className="space-y-2">
			<div className="mx-auto w-fit max-w-full rounded-xl bg-zinc-900 p-2">
				<canvas
					ref={canvas}
					role="img"
					aria-label="Vista previa de la pantalla"
					className="h-auto max-h-[45svh] w-auto max-w-full [image-rendering:pixelated]"
				/>
			</div>
			<div className="flex flex-wrap justify-center gap-2">
				<button type="button" className="btn btn-secondary" onClick={() => press(false)}>
					BOOT corto
				</button>
				<button type="button" className="btn btn-secondary" onClick={() => press(true)}>
					BOOT largo
				</button>
			</div>
			<p className="text-center text-xs text-fg-muted">Simulada en tu navegador: el botón no llega a la pantalla.</p>
			<Problems lines={images.error ? ['No se pudieron cargar las imágenes de la vista previa.'] : []} />
		</div>
	)
}
