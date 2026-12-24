import { useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type Ref } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
	createEngine,
	toRGBA,
	type AssetInput,
	type Engine,
	type Rot,
	type Send,
	type ServerVars,
	type TemplateAlert,
	type TemplateV2,
} from '@atekos/shared/v2'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { capabilities } from './studio/control'

const NO_ASSETS = {}

// Los píxeles de las imágenes de la pantalla, listos para el motor
export function useAssetData(deviceId: string, assets: api.AssetMeta[]) {
	const images = useQuery({
		queryKey: ['display-asset-data', deviceId, assets.map((a) => `${a.id}:${a.hash}`)],
		queryFn: async () =>
			Object.fromEntries(await Promise.all(assets.map(async (a) => [a.id, await api.loadAsset(deviceId, a)] as const))),
		enabled: assets.length > 0,
		staleTime: Infinity,
	})
	return { loaded: images.data ?? NO_ASSETS, error: images.error }
}

export function paintFrame(el: HTMLCanvasElement | null, engine: Engine) {
	const ctx = el?.getContext('2d')
	if (!el || !ctx) return
	const { w, h, pixels } = engine.render()
	if (el.width !== w || el.height !== h) Object.assign(el, { width: w, height: h })
	const img = ctx.createImageData(w, h)
	img.data.set(toRGBA(pixels))
	ctx.putImageData(img, 0, 0)
}

// Para quien quiera pulsar los botones de la vista previa desde fuera (la pestaña «Pantalla»)
export type PreviewApi = { press(button: number, kind: 'short' | 'long'): void; event(name: string): void }

// La plantilla (ya validada) corriendo en el navegador con el motor de referencia. Con `controls`, botones, eventos y
// variables de prueba: nada de eso llega a la pantalla.
export function EnginePreview({
	deviceId,
	template,
	vars,
	assets,
	data,
	rot,
	zoom = 1,
	controls = false,
	label = 'Vista previa de la pantalla',
	sim,
	onOutput,
}: {
	deviceId: string
	template: TemplateV2
	vars: ServerVars
	assets: api.AssetMeta[]
	/** Píxeles ya cargados (biblioteca y galería: sin pantalla de la que bajarlos) */
	data?: Record<string, AssetInput> | undefined
	rot?: Rot | undefined
	zoom?: number
	controls?: boolean
	label?: string
	/** manejo desde fuera: pulsaciones y eventos simulados */
	sim?: Ref<PreviewApi>
	/** lo que la plantilla mandó (`send`) o avisó (`alert`) al correr aquí */
	onOutput?: (o: { sends: Send[]; alerts: TemplateAlert[] }) => void
}) {
	const canvas = useRef<HTMLCanvasElement>(null)
	const engine = useRef<Engine>(null)
	const [sent, setSent] = useState<string[]>([])
	const [held, setHeld] = useState<number>()
	const [testVars, setTestVars] = useState('')
	const [problem, setProblem] = useState('')
	const fetched = useAssetData(deviceId, assets)
	const loaded = data ?? fetched.loaded
	const { error } = fetched

	const paint = () => {
		const e = engine.current
		if (!e) return
		paintFrame(canvas.current, e)
		const out = e.takeSends()
		const alerts = e.takeAlerts()
		if (onOutput && (out.length || alerts.length)) onOutput({ sends: out, alerts })
		const sends = out.map((s) => `${s.name} ${Object.keys(s.data).length ? JSON.stringify(s.data) : ''}`)
		if (controls && sends.length) setSent((old) => [...sends.reverse(), ...old].slice(0, 5))
	}

	useEffect(() => {
		engine.current = createEngine(template, {
			assets: loaded,
			now: Date.now() / 1000,
			tzOffset: -new Date().getTimezoneOffset() * 60,
			rnd: Math.random,
			deviceId,
			rot,
		})
		setHeld(undefined)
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
	}, [template, loaded, rot, deviceId])

	// Después del de arriba: un motor recién creado también recibe las variables
	useEffect(() => {
		engine.current!.setVars('replace', vars)
		paint()
	}, [vars, template, loaded, rot])

	const act = (fn: (e: Engine) => void) => {
		fn(engine.current!)
		paint()
	}
	const press = (n: number, kind: 'short' | 'long') =>
		act((e) => {
			e.button(n, 'down')
			if (kind === 'long') e.advance(800)
			e.button(n, 'up')
		})

	useImperativeHandle(sim, () => ({ press, event: (name) => act((e) => e.event(name)) }))

	const wide = [90, 270].includes(Number(rot ?? template.screen?.rot))
	const caps = controls ? capabilities(template) : undefined
	const buttons = caps ? [...new Set([0, ...caps.buttons.map((b) => Number(/\d+/.exec(b.on)![0]))])] : []

	return (
		<div className="space-y-2">
			<div
				className={wide ? 'pantalla' : 'pantalla de-pie'}
				style={{ '--ancho': `${(wide ? 320 : 172) * zoom}px` } as CSSProperties}
			>
				<div className="marco">
					<canvas ref={canvas} role="img" aria-label={label} />
				</div>
				<div className="pata" aria-hidden="true" />
			</div>
			{caps && (
				<>
					{buttons.map((n) => {
						const name = n ? `Botón ${n}` : 'BOOT'
						return (
							<div key={n} className="flex flex-wrap justify-center gap-2">
								<button type="button" className="btn btn-secondary" onClick={() => press(n, 'short')}>
									{name} corto
								</button>
								<button type="button" className="btn btn-secondary" onClick={() => press(n, 'long')}>
									{name} largo
								</button>
								<button
									type="button"
									className="btn btn-secondary"
									aria-pressed={held === n}
									onClick={() => {
										act((e) => e.button(n, held === n ? 'up' : 'down'))
										setHeld(held === n ? undefined : n)
									}}
								>
									{held === n ? `Soltar ${name}` : `Pulsar ${name}`}
								</button>
							</div>
						)
					})}
					{caps.events.length > 0 && (
						<div className="flex flex-wrap justify-center gap-2">
							{caps.events.map((name) => (
								<button key={name} type="button" className="btn btn-ghost" onClick={() => act((e) => e.event(name))}>
									Evento {name}
								</button>
							))}
						</div>
					)}
					<form
						className="flex items-end gap-2"
						onSubmit={(ev) => {
							ev.preventDefault()
							try {
								const v = JSON.parse(testVars) as ServerVars
								act((e) => e.setVars('set', v))
								setProblem('')
							} catch (err) {
								setProblem(`No es JSON válido: ${(err as Error).message}`)
							}
						}}
					>
						<label className="field min-w-0 flex-1">
							Variables de prueba (JSON)
							<input value={testVars} onChange={(e) => setTestVars(e.target.value)} placeholder='{"ventas": 12}' />
						</label>
						<button className="btn btn-secondary">Probar</button>
					</form>
					{sent.length > 0 && (
						<p className="text-xs break-words text-fg-muted">La plantilla mandó: {sent.join(' · ')}</p>
					)}
					<p className="text-center text-xs text-fg-muted">
						Simulada en tu navegador: ni los botones ni los eventos llegan a la pantalla.
					</p>
				</>
			)}
			<Problems
				lines={[
					...(problem ? [problem] : []),
					...(error ? ['No se pudieron cargar las imágenes de la vista previa.'] : []),
				]}
			/>
		</div>
	)
}
