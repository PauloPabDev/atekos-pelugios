import { useId, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router'
import type { LoginInput, RegisterInput } from '@atekos/shared'
import * as api from '../api'
import { useTitle } from '../hooks/useTitle'
import { HOLA } from '../ui/hola'
import { Thumb } from './community/common'

// ?next= solo puede ser una ruta de esta web: «//host» y «/\host» saldrían a otro sitio (open redirect),
// y el navegador quita tabuladores y saltos de línea de las URL («/\t/host» acaba en «//host»)
const safeNext = (next: string | null) => (next && /^\/(?![/\\])[^\t\n\r]*$/.test(next) ? next : '/')

// Tras entrar se vacía la caché (puede quedar la de otro usuario o un ['me'] en 401) y se va a ?next= o a /
function useEnter<T>(mutationFn: (input: T) => Promise<unknown>) {
	const qc = useQueryClient()
	const navigate = useNavigate()
	const next = useSearchParams()[0].get('next')
	const m = useMutation({
		mutationFn,
		onSuccess: () => {
			qc.removeQueries()
			navigate(safeNext(next))
		},
	})
	const onSubmit = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault()
		m.mutate(Object.fromEntries(new FormData(e.currentTarget)) as T)
	}
	// Para que el enlace entre Login y Register no pierda el destino
	const keepNext = next ? `?${new URLSearchParams({ next })}` : ''
	// Viene de escanear el QR de una pantalla: se lo recordamos, que no pierda el hilo
	return { m, onSubmit, keepNext, claiming: !!next?.startsWith('/v/') }
}

function Marca({ to, label }: { to: string; label: string }) {
	return (
		<header className="mx-auto flex min-h-14 w-full max-w-5xl items-center justify-between gap-4 px-(--margen) py-2">
			<Link to="/" className="enlace text-lg">
				Atekos
			</Link>
			<Link to={to} className="enlace">
				{label}
			</Link>
		</header>
	)
}

/** La portada para quien todavía no tiene sesión */
export function Bienvenida() {
	useTitle('Una pantalla pequeña para lo que quieras ver')
	return (
		<div className="min-h-dvh overflow-x-clip">
			<Marca to="/login" label="Entrar" />
			<main className="bienvenida mx-auto grid w-full max-w-5xl justify-items-center gap-8 px-(--margen) pb-12 text-center">
				<div className="escena a-sangre w-screen">
					<Thumb template={HOLA} label="Una pantalla de Atekos que dice «Hola, mundo»" />
				</div>
				<h1 className="max-w-2xl text-[clamp(2.125rem,6vw,3.25rem)]! leading-[1.06]!">
					Una pantalla pequeña para lo que quieras ver
				</h1>
				<p className="max-w-md">El turno, las ventas del día o un saludo. La cambias desde tu celular.</p>
				<Link to="/register" className="btn btn-primary">
					Crear mi cuenta
				</Link>
			</main>
		</div>
	)
}

function AuthFrame({
	title,
	description,
	children,
	alt,
	other,
}: {
	title: string
	description?: string | undefined
	children: ReactNode
	alt: ReactNode
	other: { to: string; label: string }
}) {
	useTitle(title)
	return (
		<div className="min-h-dvh">
			<Marca {...other} />
			<main className="mx-auto grid w-full max-w-[29rem] gap-6 px-(--margen) pt-8 pb-12">
				<h1>{title}</h1>
				{description && <p>{description}</p>}
				{children}
				<p>{alt}</p>
			</main>
		</div>
	)
}

function Campo({ label, help, ...props }: { label: string; help?: string } & InputHTMLAttributes<HTMLInputElement>) {
	const id = useId()
	return (
		<div className="grid gap-1">
			<label className="field" htmlFor={id}>
				{label}
			</label>
			<input id={id} required aria-describedby={help ? `${id}-ayuda` : undefined} {...props} />
			{help && <small id={`${id}-ayuda`}>{help}</small>}
		</div>
	)
}

export function Login() {
	const { m, onSubmit, keepNext, claiming } = useEnter<LoginInput>(api.login)
	return (
		<AuthFrame
			title="Entrar"
			description={claiming ? 'Entra y añadimos tu pantalla.' : undefined}
			other={{ to: `/register${keepNext}`, label: 'Crear cuenta' }}
			alt={
				<>
					¿No tienes cuenta?{' '}
					<Link className="link" to={`/register${keepNext}`}>
						Créala
					</Link>
				</>
			}
		>
			<form className="grid gap-6" onSubmit={onSubmit}>
				<Campo label="Correo" name="email" type="email" autoComplete="email" />
				<Campo label="Contraseña" name="password" type="password" autoComplete="current-password" />
				{m.error && (
					<p role="alert" className="alert alert-error">
						{m.error.message}
					</p>
				)}
				<button className="btn btn-primary w-full" disabled={m.isPending} aria-busy={m.isPending}>
					Entrar
				</button>
			</form>
		</AuthFrame>
	)
}

export function Register() {
	const { m, onSubmit, keepNext, claiming } = useEnter<RegisterInput>(api.register)
	return (
		<AuthFrame
			title="Crea tu cuenta"
			description={claiming ? 'Crea tu cuenta y añadimos tu pantalla.' : undefined}
			other={{ to: `/login${keepNext}`, label: 'Entrar' }}
			alt={
				<>
					¿Ya tienes cuenta?{' '}
					<Link className="link" to={`/login${keepNext}`}>
						Entra
					</Link>
				</>
			}
		>
			<form className="grid gap-6" onSubmit={onSubmit}>
				<Campo
					label="Nombre de usuario"
					name="username"
					autoComplete="username"
					autoCapitalize="none"
					maxLength={40}
					pattern="[a-zA-Z0-9_\-]+"
					help="Con él te invitan a una pantalla. Letras, números, «_» y «-»."
				/>
				<Campo label="Correo" name="email" type="email" autoComplete="email" maxLength={254} />
				<Campo
					label="Contraseña"
					name="password"
					type="password"
					autoComplete="new-password"
					minLength={10}
					maxLength={200}
					help="Mínimo 10 caracteres."
				/>
				{m.error && (
					<p role="alert" className="alert alert-error">
						{m.error.message}
					</p>
				)}
				<button className="btn btn-primary w-full" disabled={m.isPending} aria-busy={m.isPending}>
					Crear mi cuenta
				</button>
			</form>
		</AuthFrame>
	)
}
