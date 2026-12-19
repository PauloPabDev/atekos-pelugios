import { useQuery } from '@tanstack/react-query'
import { Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useMatch } from 'react-router'
import type { User } from '@atekos/shared'
import * as api from './api'
import { BrandMark, Icon, type IconName } from './components/Icon'
import { ClaimedWatcher } from './components/ClaimedWatcher'
import { LiveBanner } from './components/LiveBanner'
import { ToastProvider } from './components/Toasts'
import { Loading } from './components/ui'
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
import { GuidePage, Learn } from './pages/community/Learn'
import { Library, LibraryItemPage } from './pages/community/Library'
import { PlazaPage } from './pages/community/Plaza'
import { Links as LinksPage } from './pages/sharing/Links'
import { RoomPage, Rooms } from './pages/sharing/Rooms'
import { SharedPage, SharedWithMe } from './pages/sharing/Shared'
import { PublicDevice } from './pages/PublicDevice'

export function App() {
	return (
		<ToastProvider>
			<Routes>
				<Route path="/login" element={<Login />} />
				<Route path="/register" element={<Register />} />
				{/* La galería se ve sin cuenta, pero con sesión se puede participar */}
				<Route element={<Visitor />}>
					<Route path="/galeria" element={<Gallery />} />
					<Route path="/galeria/:id" element={<PublicationPage />} />
					<Route path="/aprende" element={<Learn />} />
					<Route path="/aprende/:name" element={<GuidePage />} />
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
					{/* Pantallas es el inicio */}
					<Route index element={<Navigate to="/displays" replace />} />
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

// Las tres secciones: lo que un cliente hace (Cuenta va en el avatar). `also` son las rutas que cuelgan de cada una
const TABS: { to: string; label: string; icon: IconName; also: RegExp }[] = [
	{
		to: '/displays',
		label: 'Mis pantallas',
		icon: 'screen',
		also: /^\/(displays|anadir|compartidas|salas|enlaces)(\/|$)/,
	},
	{ to: '/plantillas', label: 'Escenas', icon: 'cube', also: /^\/(plantillas|galeria|aprende|plaza)(\/|$)/ },
	{ to: '/conectar', label: 'Conectar', icon: 'bot', also: /^\/(conectar|tokens|autorizar)(\/|$)/ },
]

// Marco común: barra lateral en escritorio; en el móvil, cabecera arriba (56 px) y pestañas abajo (el pulgar llega)
function Shell({ user, nav = true }: { user?: User; nav?: boolean }) {
	const tabs = !!user && nav
	const { pathname } = useLocation()
	const { status } = useLive()
	// El editor de escenas es una tarea enfocada: en el móvil sin pestañas abajo, y su barra de guardar ocupa su sitio
	const editor = !!useMatch('/displays/:deviceId/plantillas/:templateId')
	const onLibrary = !!useMatch('/plantillas/:itemId')
	// El editor visual de capas necesita más ancho que el resto
	const wide = !!useMatch('/displays/:deviceId/plantillas/*') || onLibrary

	return (
		<div className={tabs ? 'min-h-dvh lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]' : 'min-h-dvh'}>
			<a
				href="#contenido"
				className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[70] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:shadow-lg"
			>
				Saltar al contenido
			</a>
			<header
				className={`sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-surface px-4 ${
					tabs ? 'lg:h-dvh lg:flex-col lg:items-stretch lg:gap-1 lg:border-r lg:border-b-0 lg:px-3 lg:py-5' : ''
				}`}
			>
				<Link to="/" className={`flex items-center gap-2.5 rounded-md px-1 ${tabs ? 'lg:mb-5' : ''}`}>
					<BrandMark />
				</Link>
				{tabs && (
					<nav
						aria-label="Principal"
						className={`fixed inset-x-0 bottom-0 z-30 grid grid-cols-3 border-t border-line bg-surface px-2 pt-1 pb-[calc(0.25rem+env(safe-area-inset-bottom))] lg:static lg:flex lg:flex-col lg:gap-0.5 lg:border-0 lg:p-0 ${editor ? 'max-lg:hidden' : ''}`}
					>
						{TABS.map(({ to, label, icon, also }) => (
							<NavLink
								key={to}
								to={to}
								className={({ isActive }) =>
									`flex h-12 flex-col items-center justify-center gap-0.5 rounded-md text-[11px] font-medium transition-colors lg:h-10 lg:flex-row lg:justify-start lg:gap-2.5 lg:px-2.5 lg:text-sm ${
										isActive || also.test(pathname) || (to === '/displays' && pathname === '/')
											? 'text-fg lg:bg-subtle'
											: 'text-fg-subtle hover:text-fg lg:text-fg-muted lg:hover:bg-subtle'
									}`
								}
							>
								<Icon name={icon} size={20} />
								{label}
							</NavLink>
						))}
					</nav>
				)}
				<div
					className={`ml-auto flex items-center gap-2 ${tabs ? 'lg:mt-auto lg:ml-0 lg:border-t lg:border-line lg:pt-3' : ''}`}
				>
					{user ? (
						<Link
							to="/cuenta"
							className="flex min-w-0 items-center gap-2 rounded-md text-sm font-medium lg:flex-1 lg:px-1"
						>
							<span
								aria-hidden="true"
								className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-semibold text-brand-hover"
							>
								{user.username.slice(0, 1).toUpperCase()}
							</span>
							<span className="max-w-32 truncate max-sm:sr-only">{user.username}</span>
						</Link>
					) : (
						<Link to={`/login?next=${encodeURIComponent(pathname)}`} className="btn btn-primary">
							Entrar
						</Link>
					)}
				</div>
			</header>
			<main
				id="contenido"
				tabIndex={-1}
				className={`mx-auto w-full ${wide ? 'max-w-7xl' : 'max-w-5xl'} px-4 py-6 outline-none sm:px-6 lg:px-10 lg:py-10 ${tabs ? (editor ? 'lg:pb-12' : 'pb-28 lg:pb-12') : ''}`}
				data-live={status}
			>
				<Outlet />
			</main>
		</div>
	)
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
