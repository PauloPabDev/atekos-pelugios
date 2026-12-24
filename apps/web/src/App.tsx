import type { CSSProperties } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, Navigate, Outlet, Route, Routes, useLocation, useMatch } from 'react-router'
import type { User } from '@atekos/shared'
import * as api from './api'
import { BrandMark } from './components/Icon'
import { ClaimedWatcher } from './components/ClaimedWatcher'
import { LiveBanner } from './components/LiveBanner'
import { TitleAnnouncer } from './components/TitleAnnouncer'
import { ToastProvider } from './components/Toasts'
import { Loading } from './components/ui'
import { Barra, useScreenBase } from './dicho/Barra'
import { LiveProvider, useLive } from './hooks/useLive'
import { Account } from './pages/Account'
import { AddDisplay } from './pages/AddDisplay'
import { Claim } from './pages/Claim'
import { Login, Register } from './pages/Auth'
import { Authorize } from './pages/Authorize'
import { Contract } from './pages/Contract'
import { Devices } from './pages/Devices'
import { DeviceActivity } from './pages/device/DeviceActivity'
import { DeviceData } from './pages/device/DeviceData'
import { DeviceLayout } from './pages/device/DeviceLayout'
import { DeviceLive } from './pages/device/DeviceLive'
import { DeviceSchedules } from './pages/device/DeviceSchedules'
import { DeviceSettings } from './pages/device/DeviceSettings'
import { Displays } from './pages/Displays'
import { DisplayActivity } from './pages/display/DisplayActivity'
import { DisplayData } from './pages/display/DisplayData'
import { DisplayLayout } from './pages/display/DisplayLayout'
import { DisplayLive } from './pages/display/DisplayLive'
import { DisplaySchedules } from './pages/display/DisplaySchedules'
import { DisplaySettings } from './pages/display/DisplaySettings'
import { DisplayTemplates } from './pages/display/DisplayTemplates'
import { TemplateEditor } from './pages/display/TemplateEditor'
import { Schedules } from './pages/Schedules'
import { Connect } from './pages/Connect'
import { Tokens } from './pages/Tokens'
import { useMeQuery } from './pages/community/common'
import { Gallery, PublicationPage } from './pages/community/Gallery'
import { Library, LibraryItemPage } from './pages/community/Library'
import { PlazaPage } from './pages/community/Plaza'
import { Links as LinksPage } from './pages/sharing/Links'
import { RoomPage, Rooms } from './pages/sharing/Rooms'
import { SharedPage, SharedPeople, SharedTemplates, SharedWithMe } from './pages/sharing/Shared'
import { PublicDevice } from './pages/PublicDevice'

export function App() {
	return (
		<ToastProvider>
			<TitleAnnouncer />
			<Routes>
				<Route path="/login" element={<Login />} />
				<Route path="/register" element={<Register />} />
				{/* La galería se ve sin cuenta, pero con sesión se puede participar */}
				<Route element={<Visitor />}>
					<Route path="/galeria" element={<Gallery />} />
					<Route path="/galeria/:id" element={<PublicationPage />} />
				</Route>
				{/* Vincular una pantalla: un solo paso, sin pestañas; funciona con o sin sesión */}
				<Route element={<Open nav={false} />}>
					<Route path="/v/:code" element={<Claim />} />
				</Route>
				<Route element={<Open />}>
					<Route path="/p/:id" element={<PublicDevice />} />
					<Route path="/contrato" element={<Contract />} />
					<Route path="*" element={<NotFound />} />
				</Route>
				<Route element={<Session />}>
					{/* El inicio: la única pantalla, o la lista */}
					<Route index element={<Home />} />
					<Route path="/displays" element={<Displays />} />
					<Route path="/anadir" element={<AddDisplay />} />
					<Route path="/cuenta" element={<Account />} />
					{/* Dispositivos y programas: fuera de la navegación, accesibles por su URL */}
					<Route path="/devices" element={<Devices />} />
					<Route path="/devices/:id" element={<DeviceLayout />}>
						<Route index element={<DeviceLive />} />
						<Route path="datos" element={<DeviceData />} />
						<Route path="programas" element={<DeviceSchedules />} />
						<Route path="programas/nuevo" element={<DeviceSchedules />} />
						<Route path="programas/:scheduleId" element={<DeviceSchedules />} />
						<Route path="actividad" element={<DeviceActivity />} />
						<Route path="ajustes" element={<DeviceSettings />} />
					</Route>
					{/* Aquí engancha el detalle de pantalla (Web B): DisplayLayout con una ruta por pestaña */}
					<Route path="/displays/:deviceId" element={<DisplayLayout />}>
						<Route index element={<DisplayLive />} />
						<Route path="datos" element={<DisplayData />} />
						<Route path="plantillas" element={<DisplayTemplates />} />
						<Route path="plantillas/nueva" element={<TemplateEditor />} />
						<Route path="plantillas/:templateId" element={<TemplateEditor />} />
						<Route path="programas" element={<DisplaySchedules />} />
						<Route path="programas/nuevo" element={<DisplaySchedules />} />
						<Route path="programas/:scheduleId" element={<DisplaySchedules />} />
						<Route path="actividad" element={<DisplayActivity />} />
						<Route path="ajustes" element={<DisplaySettings />} />
						{/* Solo de MetaDisplay 2 (las pinta DisplayLayout); en una 1.x vuelven al índice */}
						{[
							'control',
							'historial',
							'ayuda',
							'personas',
							'plantilla',
							'acciones',
							'escena',
							'compartir',
							'automatizar',
							'avanzado',
						].map((path) => (
							<Route key={path} path={path} element={<Navigate to=".." relative="path" replace />} />
						))}
					</Route>
					<Route path="/compartidas" element={<SharedWithMe />} />
					<Route path="/compartidas/:id" element={<SharedPage />} />
					<Route path="/compartidas/:id/plantillas" element={<SharedTemplates />} />
					<Route path="/compartidas/:id/compartir" element={<SharedPeople />} />
					<Route path="/enlaces" element={<LinksPage />} />
					<Route path="/salas" element={<Rooms />} />
					<Route path="/salas/:id" element={<RoomPage />} />
					<Route path="/plantillas" element={<Library />} />
					<Route path="/plantillas/:itemId" element={<LibraryItemPage />} />
					<Route path="/plaza" element={<PlazaPage />} />
					<Route path="/programas" element={<Schedules />} />
					<Route path="/conectar" element={<Connect />} />
					<Route path="/tokens" element={<Tokens />} />
					<Route path="/autorizar" element={<Authorize />} />
				</Route>
			</Routes>
		</ToastProvider>
	)
}

// Marco común: «Atekos» arriba (lleva a todas las pantallas), la página, y la barra de palabras de la pantalla
function Shell({ user, nav = true }: { user?: User; nav?: boolean }) {
	const { pathname } = useLocation()
	const { status } = useLive()
	const base = useScreenBase()
	// El editor de plantillas es una tarea enfocada: sin barra, su barra de guardar ocupa ese sitio
	const editor = !!useMatch('/displays/:deviceId/plantillas/:templateId')
	const onLibrary = !!useMatch('/plantillas/:itemId')
	// El editor visual de capas necesita más ancho que el resto
	const wide = !!useMatch('/displays/:deviceId/plantillas/*') || onLibrary
	const bar = user && nav && !editor ? base : undefined

	return (
		<div className="min-h-dvh" style={{ '--barra': bar ? 'var(--nav)' : '0px' } as CSSProperties}>
			<a
				href="#contenido"
				className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[70] focus:rounded-xl focus:bg-fg focus:px-4 focus:py-3 focus:text-canvas"
			>
				Saltar al contenido
			</a>
			<header className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-1.5 sm:px-6 lg:px-10">
				<Link to="/displays" className="flex min-h-11 items-center gap-2.5 rounded-md text-lg font-extrabold">
					<BrandMark />
				</Link>
				{user ? (
					<Link to="/cuenta" className="flex min-h-11 min-w-0 items-center rounded-md text-base font-semibold">
						<span className="truncate">
							<span className="sr-only">Mi cuenta: </span>
							{user.username}
						</span>
					</Link>
				) : (
					<Link to={`/login?next=${encodeURIComponent(pathname)}`} className="btn btn-primary">
						Entrar
					</Link>
				)}
			</header>
			<main
				id="contenido"
				tabIndex={-1}
				className={`mx-auto w-full ${wide ? 'max-w-7xl' : 'max-w-5xl'} px-4 py-4 outline-none sm:px-6 lg:px-10 lg:py-8 ${bar ? 'pb-28' : 'pb-12'}`}
				data-live={status}
			>
				<Outlet />
			</main>
			{bar && <Barra base={bar} />}
		</div>
	)
}

// Con una sola pantalla se entra directo a ella; con ninguna o varias, a la lista
function Home() {
	const own = useQuery({ queryKey: ['displays'], queryFn: api.listDisplays })
	const shared = useQuery({ queryKey: ['shared'], queryFn: api.listShared, retry: false })
	if (own.isPending || shared.isPending) return <Loading />
	const theirs = shared.data?.displays ?? []
	// una invitación por aceptar se ve en la lista
	const only = (own.data?.length ?? 0) + theirs.length === 1 && !shared.data?.invitations.length
	const to = only ? (own.data?.[0] ? `/displays/${own.data[0].deviceId}` : `/compartidas/${theirs[0]!.id}`) : '/displays'
	return <Navigate to={to} replace />
}

// Rutas protegidas: sin sesión (/auth/me → 401) redirige a /login?next=<ruta> para volver tras entrar
function Session() {
	const { pathname, search } = useLocation()
	const me = useQuery({ queryKey: ['me'], queryFn: api.me, retry: false })

	if (me.isPending)
		return (
			<main className="grid min-h-dvh place-items-center">
				<Loading />
			</main>
		)
	if (me.error instanceof api.HttpError && me.error.status === 401)
		return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />
	if (me.error)
		return (
			<main className="grid min-h-dvh place-items-center px-4">
				<div className="card w-full max-w-sm space-y-4 p-6">
					<p role="alert" className="alert alert-error">
						No se pudo cargar tu sesión: {me.error.message}
					</p>
					<button
						type="button"
						className="btn btn-primary w-full"
						onClick={() => me.refetch()}
						disabled={me.isFetching}
					>
						Reintentar
					</button>
				</div>
			</main>
		)

	// El consentimiento OAuth va sin pestañas: es un paso de un flujo, no una sección
	return (
		<LiveProvider>
			<ClaimedWatcher />
			<LiveBanner />
			<Shell user={me.data} nav={pathname !== '/autorizar'} />
		</LiveProvider>
	)
}

// Páginas públicas (contrato, vista pública, 404, vincular): no piden /auth/me por su cuenta, solo leen la sesión ya
// cacheada (Claim la pide él mismo); sin ella se ven con «Entrar»
function Open({ nav = true }: { nav?: boolean }) {
	const me = useQuery({ queryKey: ['me'], queryFn: api.me, enabled: false })
	return <Shell user={me.data} nav={nav} />
}

function Visitor() {
	const me = useMeQuery()
	// un reintento tras el 401 no desmonta la página
	if (me.isPending && !me.errorUpdateCount)
		return (
			<main className="grid min-h-dvh place-items-center">
				<Loading />
			</main>
		)
	return <Shell user={me.data} />
}

function NotFound() {
	return (
		<div className="mx-auto flex max-w-md flex-col items-center py-16 text-center">
			<p className="font-mono text-sm text-fg-subtle">404</p>
			<h1 className="mt-2">No encontramos esta página</h1>
			<p className="mt-2 text-sm text-fg-muted">El enlace está roto o la página ya no existe.</p>
			<Link to="/" className="btn btn-primary mt-6">
				Ir a mis pantallas
			</Link>
		</div>
	)
}
