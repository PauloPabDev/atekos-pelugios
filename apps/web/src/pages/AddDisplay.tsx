import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'
import { CreateDisplayInput } from '@atekos/shared'
import * as api from '../api'
import { StepLink, StepPortal, StepWifi } from '../components/Illustrations'
import { Problems } from '../components/Problems'
import { PageHeader } from '../components/ui'
import { useLive } from '../hooks/useLive'
import { useTitle } from '../hooks/useTitle'

const STEPS = [
	{
		art: <StepWifi />,
		title: 'Conecta tu móvil a la pantalla',
		text: 'Enciéndela. Verás un primer código QR: escanéalo con la cámara y tu móvil se une a su WiFi.',
	},
	{
		art: <StepPortal />,
		title: 'Elige tu WiFi',
		text: 'Aparece un segundo código. Escanéalo, escoge la red de tu casa y escribe su clave.',
	},
	{
		art: <StepLink />,
		title: 'Escanea el código de vincular',
		text: 'El tercer código te trae a esta web. Entra o crea tu cuenta, ponle nombre y listo.',
	},
]

export function AddDisplay() {
	useTitle('Añadir pantalla')
	const { status } = useLive()
	return (
		<div className="mx-auto max-w-3xl">
			<PageHeader
				back={
					<Link to="/displays" className="link mb-2 inline-block text-sm">
						‹ Pantallas
					</Link>
				}
				title="Añadir pantalla"
				description="Tres pasos y sin escribir nada: la propia pantalla te va guiando."
			/>
			<ol className="grid gap-4 sm:grid-cols-3">
				{STEPS.map((s, i) => (
					<li key={s.title} className="card flex flex-col gap-3 p-4">
						{s.art}
						<div>
							<p className="text-xs font-medium text-brand">Paso {i + 1} de 3</p>
							<h2 className="mt-0.5 text-base">{s.title}</h2>
							<p className="mt-1 text-sm text-fg-muted">{s.text}</p>
						</div>
					</li>
				))}
			</ol>

			<p
				role="status"
				className="mt-6 flex items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3 text-sm text-fg-muted"
			>
				<span className={status === 'live' ? 'dot dot-live motion-safe:animate-pulse' : 'dot'} aria-hidden="true" />
				{status === 'live'
					? 'Esperando a tu pantalla: cuando se vincule, te llevamos a ella.'
					: 'Sin conexión con el servidor: aun así puedes vincularla, pero tendrás que abrirla tú desde Pantallas.'}
			</p>

			<div className="mt-6 space-y-2 text-sm text-fg-muted">
				<p>
					<strong className="font-medium text-fg">¿El código no funciona?</strong> Caducan a los 30 minutos: la pantalla
					muestra uno nuevo solo, vuelve a mirarla.
				</p>
				<p>
					<strong className="font-medium text-fg">¿Quieres empezar de cero?</strong> Mantén pulsado el botón BOOT: a los
					5 segundos borra la WiFi (conserva tu cuenta) y a los 12 lo borra todo.
				</p>
			</div>

			<details className="card mt-8 p-4">
				<summary>Tengo un token / servidor propio</summary>
				<Advanced />
			</details>
		</div>
	)
}

// La vía de siempre: se registra la pantalla con su identificador y se crea su token a mano
function Advanced() {
	const qc = useQueryClient()
	const navigate = useNavigate()
	const [invalid, setInvalid] = useState<string[]>([])
	const create = useMutation({
		mutationFn: api.createDisplay,
		onSuccess: async (d) => {
			await qc.invalidateQueries({ queryKey: ['displays'] })
			navigate(`/tokens?pantalla=${d.id}`)
		},
	})
	const onSubmit = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault()
		// Además del pattern del navegador: CreateDisplayInput normaliza el hex a mayúsculas
		const parsed = CreateDisplayInput.safeParse(Object.fromEntries(new FormData(e.currentTarget)))
		setInvalid(parsed.success ? [] : api.issueLines(parsed.error.issues))
		if (parsed.success) create.mutate(parsed.data)
	}
	return (
		<form className="mt-3 space-y-4" onSubmit={onSubmit} aria-label="Registrar con identificador">
			<p className="text-sm text-fg-muted">
				Para pantallas que ya tienes configuradas con una clave de acceso (token) o con tu propio servidor. Registra la
				pantalla con el identificador que ella muestra y, a continuación, crea su clave.
			</p>
			<div className="grid items-start gap-4 sm:grid-cols-2">
				<div className="flex flex-col gap-1.5">
					<label className="field">
						Identificador de la pantalla
						<input
							name="deviceId"
							// Sin mayúsculas visuales: el prefijo «md-» va en minúsculas y verlo como «MD-» confunde
							className="font-mono"
							required
							pattern="md-[0-9a-fA-F]{12}"
							placeholder="md-34B7DA01ABCD"
							autoComplete="off"
							spellCheck={false}
							aria-describedby="device-id-hint"
						/>
					</label>
					<small id="device-id-hint">«md-» y 12 letras o números; la pantalla lo enseña en su portal.</small>
				</div>
				<label className="field">
					Nombre
					<input name="name" required maxLength={80} />
				</label>
			</div>
			<Problems lines={[...invalid, ...api.errorLines(create.error)]} />
			<button className="btn btn-primary" disabled={create.isPending} aria-busy={create.isPending}>
				Registrar y crear su clave
			</button>
		</form>
	)
}
