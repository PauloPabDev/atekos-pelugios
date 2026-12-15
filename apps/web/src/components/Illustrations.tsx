// Ilustraciones simples (SVG propios, decorativas) de lo que enseña la placa. Usan los colores del tema.
import type { ReactNode } from 'react'

// Un QR de adorno: tres marcas de esquina y módulos repartidos a mano
const MODULES = [
	[3, 0],
	[5, 0],
	[4, 1],
	[3, 2],
	[5, 2],
	[0, 3],
	[2, 3],
	[4, 3],
	[6, 3],
	[3, 4],
	[5, 4],
	[4, 5],
	[6, 5],
	[3, 6],
	[5, 6],
	[1, 4],
	[2, 5],
	[6, 1],
]
function Qr({ x, y, size }: { x: number; y: number; size: number }) {
	const u = size / 7
	const mark = (cx: number, cy: number) => (
		<g key={`${cx}${cy}`}>
			<rect
				x={x + cx * u}
				y={y + cy * u}
				width={3 * u}
				height={3 * u}
				rx={0.4}
				fill="none"
				stroke="currentColor"
				strokeWidth={u * 0.5}
			/>
			<rect x={x + (cx + 1) * u} y={y + (cy + 1) * u} width={u} height={u} fill="currentColor" />
		</g>
	)
	return (
		<g>
			{[mark(0, 0), mark(4, 0), mark(0, 4)]}
			{MODULES.filter(([a, b]) => !((a! < 3 && b! < 3) || (a! > 3 && b! < 3) || (a! < 3 && b! > 3))).map(([a, b]) => (
				<rect key={`${a}${b}`} x={x + a! * u} y={y + b! * u} width={u} height={u} fill="currentColor" />
			))}
		</g>
	)
}

function Frame({ children, label }: { children: ReactNode; label: string }) {
	return (
		<svg viewBox="0 0 160 120" role="img" aria-label={label} className="mx-auto h-auto max-h-36 w-full text-fg">
			{/* la placa */}
			<rect x="10" y="14" width="58" height="92" rx="9" className="fill-zinc-900" />
			<rect x="15" y="21" width="48" height="78" rx="4" className="fill-zinc-800" />
			{/* el móvil */}
			<g transform="translate(96 22)">
				<rect width="50" height="88" rx="9" className="fill-surface stroke-line-strong" strokeWidth="2" />
				<rect x="4" y="9" width="42" height="70" rx="3" className="fill-subtle" />
			</g>
			{children}
		</svg>
	)
}

// Paso 1: el primer QR de la placa conecta el móvil a su WiFi
export const StepWifi = () => (
	<Frame label="La pantalla muestra un código QR y el móvil lo escanea para conectarse a ella">
		<g className="text-zinc-100">
			<Qr x={22} y={36} size={34} />
		</g>
		<g className="text-brand" strokeLinecap="round" fill="none" stroke="currentColor" strokeWidth="3">
			<path d="M114 56a14 14 0 0 1 18 0" />
			<path d="M108 49a23 23 0 0 1 30 0" />
			<circle cx="123" cy="64" r="2" fill="currentColor" />
		</g>
		<path
			d="M72 60h18m-6-6 6 6-6 6"
			fill="none"
			className="stroke-fg-subtle"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
		/>
	</Frame>
)

// Paso 2: el portal para elegir la WiFi de casa
export const StepPortal = () => (
	<Frame label="En el móvil se abre una página para elegir tu WiFi">
		<g className="text-zinc-100">
			<Qr x={22} y={36} size={34} />
		</g>
		<g transform="translate(103 36)" strokeLinecap="round">
			<rect width="36" height="8" rx="3" className="fill-brand" />
			<rect y="14" width="36" height="8" rx="3" className="fill-line-strong" />
			<rect y="28" width="26" height="8" rx="3" className="fill-line-strong" />
			<rect y="42" width="36" height="9" rx="3" className="fill-success" />
		</g>
		<path
			d="M72 60h18m-6-6 6 6-6 6"
			fill="none"
			className="stroke-fg-subtle"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
		/>
	</Frame>
)

// Paso 3: el QR de vincular lleva a esta web
export const StepLink = () => (
	<Frame label="El tercer código QR lleva a esta web para vincular la pantalla a tu cuenta">
		<g className="text-zinc-100">
			<Qr x={22} y={36} size={34} />
		</g>
		<path
			d="M72 60h18m-6-6 6 6-6 6"
			fill="none"
			className="stroke-fg-subtle"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
		/>
		<g transform="translate(103 42)" fill="none" strokeLinecap="round" strokeLinejoin="round">
			<circle cx="18" cy="14" r="14" className="fill-success-soft stroke-success" strokeWidth="2.5" />
			<path d="M11 14l5 5 9-10" className="stroke-success" strokeWidth="3" />
		</g>
	</Frame>
)

// Estado vacío: una pantalla con su QR esperando
export function EmptyArt() {
	return (
		<svg viewBox="0 0 120 96" aria-hidden="true" className="h-auto w-36 text-fg">
			<rect x="30" y="6" width="60" height="84" rx="10" className="fill-zinc-900" />
			<rect x="36" y="14" width="48" height="68" rx="4" className="fill-zinc-800" />
			<g className="text-zinc-100">
				<Qr x={43} y={30} size={34} />
			</g>
			<g
				className="text-brand motion-safe:animate-pulse"
				fill="none"
				stroke="currentColor"
				strokeWidth="3"
				strokeLinecap="round"
			>
				<path d="M8 40a24 24 0 0 0 0 16M16 34a34 34 0 0 0 0 28" />
				<path d="M112 40a24 24 0 0 1 0 16M104 34a34 34 0 0 1 0 28" />
			</g>
		</svg>
	)
}
