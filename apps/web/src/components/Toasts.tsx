import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Icon } from './Icon'

export type Toast = {
	text: string
	title?: string
	kind?: 'info' | 'success' | 'warn' | 'error'
	/** Un enlace de acción («Abrir») */
	action?: { label: string; to: string }
}
type Item = Toast & { id: number }

const Ctx = createContext<(t: Toast) => void>(() => {})
/** `const toast = useToast(); toast({ kind: 'success', text: '…' })` */
export const useToast = () => useContext(Ctx)

const TONE = {
	info: 'border-line',
	success: 'border-green-500/40',
	warn: 'border-amber-500/50',
	error: 'border-red-500/50',
} as const
const MAX = 3
const MS = 5000

// Avisos discretos abajo (encima de las pestañas en el móvil). aria-live + role=status: se anuncian sin robar el foco;
// sin avisos no hay ningún role=status en la página (las pruebas buscan el suyo)
export function ToastProvider({ children }: { children: ReactNode }) {
	const [items, setItems] = useState<Item[]>([])
	const n = useRef(0)
	const close = useCallback((id: number) => setItems((l) => l.filter((t) => t.id !== id)), [])
	const push = useCallback((t: Toast) => {
		const id = ++n.current
		setItems((l) => [...l.slice(-(MAX - 1)), { ...t, id }])
	}, [])
	const value = useMemo(() => push, [push])
	return (
		<Ctx.Provider value={value}>
			{children}
			<div
				aria-live="polite"
				className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 flex flex-col items-center gap-2 px-4 lg:bottom-6"
			>
				{items.map((t) => (
					<ToastItem key={t.id} toast={t} close={close} />
				))}
			</div>
		</Ctx.Provider>
	)
}

// Se va solo, salvo un error (hay que leerlo y cerrarlo) o mientras se está encima o con el foco dentro (WCAG 2.2.1)
function ToastItem({ toast: t, close }: { toast: Item; close: (id: number) => void }) {
	const [held, setHeld] = useState(false)
	useEffect(() => {
		if (held || t.kind === 'error') return
		const timer = setTimeout(() => close(t.id), MS)
		return () => clearTimeout(timer)
	}, [held, t, close])
	return (
		<div
			role={t.kind === 'error' ? 'alert' : 'status'}
			onPointerEnter={() => setHeld(true)}
			onPointerLeave={() => setHeld(false)}
			onFocus={() => setHeld(true)}
			onBlur={() => setHeld(false)}
			className={`pointer-events-auto flex w-full max-w-sm animate-fade-in items-start gap-3 rounded-lg border bg-surface px-3.5 py-3 text-sm shadow-lg ${TONE[t.kind ?? 'info']}`}
		>
			<span
				aria-hidden="true"
				className={`mt-1 size-2 shrink-0 rounded-full ${t.kind === 'success' ? 'bg-success' : t.kind === 'warn' ? 'bg-amber-500' : t.kind === 'error' ? 'bg-danger' : 'bg-fg-subtle'}`}
			/>
			<div className="min-w-0 flex-1">
				{t.title && <p className="font-medium text-fg">{t.title}</p>}
				<p className="break-words text-fg-muted">{t.text}</p>
				{t.action && (
					<Link to={t.action.to} className="link mt-1 inline-block" onClick={() => close(t.id)}>
						{t.action.label}
					</Link>
				)}
			</div>
			<button
				type="button"
				className="-m-1.5 grid size-8 place-items-center rounded-md text-fg-subtle hover:text-fg"
				aria-label="Cerrar aviso"
				onClick={() => close(t.id)}
			>
				<Icon name="x" size={16} />
			</button>
		</div>
	)
}
