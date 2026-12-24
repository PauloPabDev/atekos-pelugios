import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'
import * as api from '../../api'
import { Icon } from '../../components/Icon'
import { Problems } from '../../components/Problems'
import { Status } from '../../components/Status'
import { useLiveDisplay } from '../../hooks/useLive'
import { Bandeja } from '../../dicho/Bandeja'
import { Palabra } from '../../dicho/Palabra'
import { useScreenColor } from '../../dicho/useScreenColor'
import { resetDisplay } from './client'
import { EXPLAIN } from './common'
import { AdvancedTab } from './AdvancedTab'
import { Constants } from './Constants'
import { useCopy } from './copy'
import type { D } from './DisplayLayout'

const RESET_EXPLAIN: Record<string, string> = {
	offline:
		'La pantalla no está conectada: no se puede restablecer desde aquí. Mantén pulsado su botón BOOT 5 segundos.',
	unsupported_by_device: 'Esta pantalla necesita el firmware 2.4 para restablecerse desde aquí.',
	...EXPLAIN,
}

export function SettingsTab({ d }: { d: D }) {
	return (
		<div className="mx-auto max-w-2xl space-y-8">
			<Phrase d={d} />
			<AdvancedTab d={d} />
			<Constants d={d} />
			<Memory d={d} />
			<Advanced d={d} />
			{/* lo delicado, al final y con palabras */}
			<Restart d={d} />
			<Danger d={d} />
		</div>
	)
}

const TURNS = ['derecha', 'de lado', 'al revés', 'de lado, al otro lado']

// «Se llama X, brilla al N % y está derecha.» El nombre se escribe en la frase; brillo y giro se mandan a la pantalla
// al momento, así que necesitan que esté conectada
function Phrase({ d }: { d: D }) {
	const qc = useQueryClient()
	const live = useLiveDisplay(d.deviceId)
	const online = live?.online ?? d.online
	useScreenColor(undefined)
	// Una sola lectura de lo que informa la pantalla (brillo y giro actuales); después manda el flujo en vivo
	const state = useQuery({
		queryKey: ['display', d.deviceId, 'state'],
		queryFn: () => api.getDisplayState(d.deviceId),
		staleTime: 60_000,
	})
	const reported = state.data?.state
	const [tray, setTray] = useState<'brillo' | 'giro'>()
	const [brightness, setBrightness] = useState<number>()
	const [turned, setTurned] = useState<number>()
	const percent = brightness ?? reported?.brightness ?? 25
	const fixed = d.template.screen?.brightness
	const base = Number(d.template.screen?.rot ?? 0) || 0
	const rot = turned ?? reported?.rot
	const turn = rot === undefined ? 'como la puso su plantilla' : TURNS[((rot - base + 360) % 360) / 90]!

	const rename = useMutation({
		mutationFn: (name: string) => api.patchDisplay(d.deviceId, { name }),
		onSuccess: () =>
			Promise.all([
				qc.invalidateQueries({ queryKey: ['display', d.deviceId] }),
				qc.invalidateQueries({ queryKey: ['displays'] }),
			]),
	})
	const command = useMutation({
		mutationFn: (c: Parameters<typeof api.sendDisplayCommand>[1]) => api.sendDisplayCommand(d.deviceId, c),
	})
	const cmd = useMutation({ mutationFn: (c: api.CmdV2) => api.sendCmd(d.deviceId, c) })

	// el brillo se manda al dejar de moverlo
	const send = useRef(command.mutate)
	send.current = command.mutate
	useEffect(() => {
		if (brightness === undefined || !online) return
		const t = setTimeout(() => send.current({ type: 'display.brightness', percent: brightness }), 500)
		return () => clearTimeout(t)
	}, [brightness, online])

	const save = (input: HTMLInputElement) => {
		const name = input.value.trim()
		if (!name) input.value = d.name
		else if (name !== d.name) rename.mutate(name)
	}

	return (
		<section aria-label="Cómo está" className="space-y-4">
			<form
				onSubmit={(e) => {
					e.preventDefault()
					save(e.currentTarget.elements.namedItem('name') as HTMLInputElement)
				}}
			>
				<p className="media leading-[1.9]!">
					Se llama{' '}
					<input
						key={d.name}
						name="name"
						className="w-input"
						aria-label="Nombre"
						maxLength={80}
						size={Math.max(6, d.name.length)}
						defaultValue={d.name}
						onBlur={(e) => save(e.currentTarget)}
					/>
					, brilla al{' '}
					<Palabra
						text={`${percent} %`}
						label="Brillo"
						open={tray === 'brillo'}
						onClick={() => setTray('brillo')}
						{...(online ? { number: { value: percent, min: 1, max: 50, onChange: setBrightness } } : {})}
					/>{' '}
					y está <Palabra text={turn} label="Giro" open={tray === 'giro'} onClick={() => setTray('giro')} />.
				</p>
			</form>

			{!online && (
				<p className="alert alert-info">
					La pantalla no está conectada: el brillo, el giro y la hora no se pueden enviar hasta que lo esté.
				</p>
			)}

			{tray === 'brillo' && (
				<Bandeja title="Brillo" onClose={() => setTray(undefined)}>
					<label htmlFor="brillo-base" className="sr-only">
						Brillo base
					</label>
					<input
						id="brillo-base"
						type="range"
						min={1}
						max={50}
						value={percent}
						disabled={!online}
						aria-describedby="brillo-ayuda"
						className="w-full"
						onChange={(e) => setBrightness(Number(e.target.value))}
					/>
					<p id="brillo-ayuda" className="text-sm">
						{percent} %. Como mucho 50 %, para no forzar la pantalla.
						{fixed !== undefined
							? ` La plantilla puesta pide su propio brillo (${fixed} %) y lo mantiene mientras esté puesta.`
							: ' Una plantilla puede fijar el suyo mientras esté puesta.'}
					</p>
				</Bandeja>
			)}
			{tray === 'giro' && (
				<Bandeja title="Cómo está" onClose={() => setTray(undefined)}>
					<div className="flex flex-wrap gap-2 py-1">
						{TURNS.map((label, i) => {
							const value = (base + i * 90) % 360
							return (
								<button
									key={label}
									type="button"
									className={rot === value ? 'btn btn-primary' : 'btn btn-secondary'}
									aria-pressed={rot === value}
									disabled={!online || cmd.isPending}
									onClick={() => cmd.mutate({ op: 'rotate', rot: value }, { onSuccess: () => setTurned(value) })}
								>
									{label}
								</button>
							)
						})}
					</div>
					<p className="text-sm">Se aplica ya. Para que quede fijo, cámbialo en el editor de la plantilla.</p>
				</Bandeja>
			)}

			<div>
				<Status m={rename} text="Guardado." />
				<Status m={command} text="Enviado." />
				<Status m={cmd} text="Enviado." />
				<Problems lines={[rename, command, cmd].flatMap((m) => api.errorLines(m.error, EXPLAIN))} />
			</div>

			<div className="flex flex-wrap gap-2">
				<button
					type="button"
					className="btn btn-secondary"
					disabled={!online || cmd.isPending}
					onClick={() => cmd.mutate({ op: 'tz', offset: -new Date().getTimezoneOffset() * 60 })}
				>
					Usar la hora y la zona de este navegador
				</button>
				<button
					type="button"
					className="btn btn-ghost"
					disabled={!online || command.isPending}
					onClick={() => command.mutate({ type: 'display.refresh' })}
				>
					Redibujar la pantalla
				</button>
			</div>
		</section>
	)
}

// Reiniciar (sin perder nada) y Restablecer (borra lo de la pantalla; conserva su vínculo con tu cuenta)
function Restart({ d }: { d: D }) {
	const live = useLiveDisplay(d.deviceId)
	const online = live?.online ?? d.online
	const [confirm, setConfirm] = useState<'reboot' | 'reset'>()
	const reboot = useMutation({
		mutationFn: () => api.sendCmd(d.deviceId, { op: 'reboot' }),
		onSuccess: () => setConfirm(undefined),
	})
	const reset = useMutation({
		mutationFn: () => resetDisplay(d.deviceId, 'soft'),
		onSuccess: () => setConfirm(undefined),
	})

	return (
		<section className="card divide-y divide-line" aria-labelledby="reinicio">
			<div className="space-y-1 p-4 sm:p-5">
				<h2 id="reinicio">Reiniciar y restablecer</h2>
				{!online && (
					<p className="text-sm text-fg-muted">
						La pantalla no está conectada: no se puede enviar ninguna de las dos órdenes.
					</p>
				)}
			</div>
			<div className="space-y-3 p-4 sm:p-5">
				<h3 className="text-sm font-medium text-fg">Reiniciar</h3>
				<p className="text-sm text-fg-muted">
					Apaga y enciende la pantalla. No borra nada: vuelve con su plantilla y sus datos.
				</p>
				{confirm === 'reboot' ? (
					<div className="flex flex-wrap gap-2">
						<button
							type="button"
							className="btn btn-primary"
							disabled={reboot.isPending}
							onClick={() => reboot.mutate()}
						>
							Sí, reiniciar
						</button>
						<button type="button" className="btn btn-secondary" onClick={() => setConfirm(undefined)}>
							Cancelar
						</button>
					</div>
				) : (
					<button type="button" className="btn btn-secondary" disabled={!online} onClick={() => setConfirm('reboot')}>
						Reiniciar la pantalla
					</button>
				)}
				<Status m={reboot} text="Reinicio enviado." />
				<Problems lines={api.errorLines(reboot.error, EXPLAIN)} />
			</div>
			<div className="space-y-3 p-4 sm:p-5">
				<h3 className="text-sm font-medium text-fg">Restablecer</h3>
				<p className="text-sm text-fg-muted">
					Borra de la pantalla el WiFi, la plantilla, las imágenes y los datos guardados. Conserva su identidad y su
					vínculo con tu cuenta: al terminar abre su portal para elegir el WiFi y vuelve sola contigo. En el servidor no
					se borra nada.
				</p>
				{confirm === 'reset' ? (
					<div role="alert" className="alert alert-warning space-y-3">
						<p>
							¿Restablecer «{d.name}»? Perderá el WiFi y tendrás que volver a elegirlo desde su portal. No se puede
							deshacer.
						</p>
						<div className="flex flex-wrap gap-2">
							<button
								type="button"
								className="btn btn-danger"
								disabled={reset.isPending}
								onClick={() => reset.mutate()}
							>
								Sí, restablecer
							</button>
							<button type="button" className="btn btn-secondary" autoFocus onClick={() => setConfirm(undefined)}>
								Cancelar
							</button>
						</div>
					</div>
				) : (
					<button
						type="button"
						className="btn btn-danger-outline"
						disabled={!online}
						onClick={() => setConfirm('reset')}
					>
						Restablecer la pantalla
					</button>
				)}
				<Status m={reset} text="Orden enviada: la pantalla se restablecerá en unos segundos." />
				<Problems lines={api.errorLines(reset.error, RESET_EXPLAIN)} />
			</div>
		</section>
	)
}

// Para quien conecta la placa a mano o usa la API
function Advanced({ d }: { d: D }) {
	const copy = useCopy()
	return (
		<details className="card">
			<summary className="cursor-pointer px-4 py-3 text-sm font-medium text-fg sm:px-5">Opciones avanzadas</summary>
			<div className="divide-y divide-line border-t border-line">
				<div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
					<div className="min-w-0 flex-1 basis-48">
						<p className="text-sm text-fg-muted">Identificador de la placa</p>
						<p className="mono break-all">{d.deviceId}</p>
					</div>
					<button type="button" className="btn btn-secondary" onClick={() => void copy(d.deviceId, 'el identificador')}>
						<Icon name="copy" size={16} />
						Copiar
					</button>
				</div>
				<div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
					<p className="min-w-0 flex-1 basis-48 text-sm text-fg-muted">
						Lo normal es vincularla con el QR. Si la conectas a mano, necesita una clave de acceso propia.
					</p>
					{/* ?pantalla: para que Tokens preseleccione esta pantalla cuando lo lea */}
					<Link to={`/tokens?pantalla=${d.id}`} className="btn btn-ghost -mr-3">
						Crear una clave de acceso
						<Icon name="chevron" size={16} />
					</Link>
				</div>
			</div>
		</details>
	)
}

// Borrar = desvincular: la placa se entera, borra su vínculo y vuelve a enseñar el QR (SPEC §3.4)
function Danger({ d }: { d: D }) {
	const qc = useQueryClient()
	const navigate = useNavigate()
	const [asking, setAsking] = useState(false)
	const [typed, setTyped] = useState('')
	const del = useMutation({
		mutationFn: () => api.deleteDisplay(d.deviceId),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: ['displays'] })
			navigate('/displays')
		},
	})
	const ok = typed.trim() === d.name.trim()

	return (
		<section aria-labelledby="peligro">
			<div className="card border-red-200 p-4 sm:p-5">
				<h2 id="peligro">Zona de peligro</h2>
				{asking ? (
					<form
						className="mt-2 space-y-3"
						onSubmit={(e) => {
							e.preventDefault()
							if (ok) del.mutate()
						}}
					>
						<p className="text-sm text-fg">
							Se borran sus plantillas, imágenes, datos, programas y acciones, y sus claves de acceso dejan de funcionar.
							La placa se desvincula de tu cuenta y vuelve a enseñar un QR para vincularla de nuevo. No se puede
							deshacer.
						</p>
						<label className="field sm:max-w-sm">
							Escribe «{d.name}» para confirmar
							<input
								value={typed}
								autoComplete="off"
								spellCheck={false}
								autoFocus
								onChange={(e) => setTyped(e.target.value)}
							/>
						</label>
						<div className="flex flex-wrap gap-2">
							<button className="btn btn-danger" disabled={!ok || del.isPending} aria-busy={del.isPending}>
								Sí, borrar y desvincular
							</button>
							<button
								type="button"
								className="btn btn-secondary"
								onClick={() => {
									setAsking(false)
									setTyped('')
								}}
							>
								Cancelar
							</button>
						</div>
						<Problems lines={api.errorLines(del.error)} />
					</form>
				) : (
					<div className="mt-1 flex flex-wrap items-center justify-between gap-3">
						<p className="min-w-0 flex-1 basis-56 text-sm text-fg-muted">
							Quita la pantalla de tu cuenta y la desvincula: la placa vuelve a pedir que la vincules.
						</p>
						<button type="button" className="btn btn-danger-outline" onClick={() => setAsking(true)}>
							<Icon name="trash" size={16} />
							Borrar y desvincular esta pantalla
						</button>
					</div>
				)}
			</div>
		</section>
	)
}

const kb = (bytes: number) => `${(bytes / 1024).toLocaleString('es', { maximumFractionDigits: 1 })} KB`

// Lo que admite la placa (lo que dijo al conectarse) y lo que tiene libre ahora (lo que cuenta por el flujo en vivo)
function Memory({ d }: { d: D }) {
	const live = useLiveDisplay(d.deviceId)?.info
	const { limits, mem } = d.info ?? {}
	const heap = live?.heap ?? mem?.heap
	const fs = live?.fs ?? mem?.fs
	const rows: [string, string | undefined][] = [
		[
			'Memoria libre',
			heap === undefined
				? undefined
				: kb(heap) + (mem && live?.heap === undefined ? ` (bloque mayor: ${kb(mem.block)})` : ''),
		],
		['Almacenamiento libre', fs === undefined ? undefined : kb(fs)],
		['Encendida hace', live?.uptime === undefined ? undefined : `${Math.floor(live.uptime / 60)} min`],
		['Errores de la plantilla', live?.errors === undefined ? undefined : String(live.errors)],
		['Plantilla máxima', limits?.tpl === undefined ? undefined : kb(limits.tpl)],
		['Imágenes', limits?.assets === undefined ? undefined : `${kb(limits.assets)} como máximo`],
	]
	const shown = rows.filter((r): r is [string, string] => r[1] !== undefined)
	if (!shown.length && !d.info?.problems?.length) return null
	return (
		<section className="card" aria-labelledby="memoria">
			<h2 id="memoria" className="border-b border-line px-4 py-3 sm:px-5">
				Memoria de la placa
			</h2>
			<div className="space-y-3 p-4 text-sm sm:p-5">
				<dl className="grid grid-cols-2 gap-x-4 gap-y-2">
					{shown.map(([k, v]) => (
						<div key={k}>
							<dt className="text-fg-muted">{k}</dt>
							<dd className="font-medium">{v}</dd>
						</div>
					))}
				</dl>
				{d.info?.problems?.map((p) => (
					<p key={p.code} className="alert alert-warning">
						La pantalla avisa: {p.message}
					</p>
				))}
			</div>
		</section>
	)
}
