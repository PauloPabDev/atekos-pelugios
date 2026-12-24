import type { FormEvent, InputHTMLAttributes, ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router'
import type { LoginInput, RegisterInput } from '@atekos/shared'
import * as api from '../api'
import { BrandMark } from '../components/Icon'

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

// Pantalla de entrada: marca, el formulario dicho en una frase y el enlace a la otra acción
function AuthFrame({
	title,
	description,
	children,
	alt,
}: {
	title: string
	description: string
	children: ReactNode
	alt: ReactNode
}) {
	return (
		<main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center px-4 py-12">
			<p className="mb-8 flex items-center gap-2.5">
				<BrandMark />
			</p>
			<h1>{title}</h1>
			<p className="mt-1 text-fg-muted">{description}</p>
			{children}
			<p className="mt-6 text-fg-muted">{alt}</p>
		</main>
	)
}

// Una casilla dentro de la frase: el nombre accesible va aparte, la frase ya lo dice a la vista
function Hueco({ label, ...props }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
	return <input className="w-input" aria-label={label} required size={14} {...props} />
}

export function Login() {
	const { m, onSubmit, keepNext, claiming } = useEnter<LoginInput>(api.login)
	return (
		<AuthFrame
			title="Entrar"
			description={claiming ? 'Entra y vinculamos tu pantalla.' : 'Mira y cambia lo que muestran tus pantallas.'}
			alt={
				<>
					¿No tienes cuenta?{' '}
					<Link className="link" to={`/register${keepNext}`}>
						Regístrate
					</Link>
				</>
			}
		>
			<form className="mt-8 space-y-6" onSubmit={onSubmit}>
				<p className="media leading-[1.9]!">
					Mi correo es <Hueco label="Correo electrónico" name="email" type="email" autoComplete="email" /> y mi
					contraseña, <Hueco label="Contraseña" name="password" type="password" autoComplete="current-password" />.
				</p>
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
			title="Crear cuenta"
			description={claiming ? 'Crea tu cuenta y vinculamos tu pantalla.' : 'Solo necesitas un correo y una contraseña.'}
			alt={
				<>
					¿Ya tienes cuenta?{' '}
					<Link className="link" to={`/login${keepNext}`}>
						Entra
					</Link>
				</>
			}
		>
			<form className="mt-8 space-y-6" onSubmit={onSubmit}>
				<p className="media leading-[1.9]!">
					Me llamo{' '}
					<Hueco
						label="Nombre de usuario"
						name="username"
						autoComplete="username"
						maxLength={40}
						pattern="[a-zA-Z0-9_\-]+"
						aria-describedby="username-hint"
					/>{' '}
					y mi correo es{' '}
					<Hueco label="Correo electrónico" name="email" type="email" autoComplete="email" maxLength={254} />. Mi
					contraseña es{' '}
					<Hueco
						label="Contraseña"
						name="password"
						type="password"
						autoComplete="new-password"
						minLength={10}
						maxLength={200}
						aria-describedby="password-hint"
					/>
					.
				</p>
				<p className="text-sm text-fg-muted">
					<span id="username-hint">El nombre: letras, números, «_» y «-».</span>{' '}
					<span id="password-hint">La contraseña: mínimo 10 caracteres.</span>
				</p>
				{m.error && (
					<p role="alert" className="alert alert-error">
						{m.error.message}
					</p>
				)}
				<button className="btn btn-primary w-full" disabled={m.isPending} aria-busy={m.isPending}>
					Crear cuenta
				</button>
			</form>
		</AuthFrame>
	)
}
