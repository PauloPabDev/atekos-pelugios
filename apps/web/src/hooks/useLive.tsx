// Tiempo real para toda la web: un único EventSource (SPEC-2.4 §7) y los ganchos para leerlo.
//   <LiveProvider> (ya montado en el marco de la sesión) · useLive() · useLiveDisplay(clave) · useLiveEvents(clave, tipo, cb)
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useToast } from '../components/Toasts'
import {
	LiveStore,
	type Connection,
	type LiveDisplayState,
	type LiveEvents,
	type LiveEventType,
	type LiveStatus,
	type SourceFactory,
} from './liveStore'

// Fuera del proveedor (una pieza suelta en un test) hay un almacén parado: nunca falla, nunca dice «en vivo»
const idle = new LiveStore(null)
const Ctx = createContext<LiveStore>(idle)

export function LiveProvider({
	children,
	source,
	store: injected,
}: {
	children: ReactNode
	/** Cómo abrir el EventSource (los tests pasan un doble) */
	source?: SourceFactory
	store?: LiveStore
}) {
	const [store] = useState(() => injected ?? new LiveStore(source))
	useEffect(() => {
		store.start()
		return () => store.stop()
	}, [store])
	return (
		<Ctx.Provider value={store}>
			<LiveEffects store={store} />
			{children}
		</Ctx.Provider>
	)
}

// Lo que el flujo provoca fuera de él: refrescar datos del servidor y avisar con un toast
function LiveEffects({ store }: { store: LiveStore }) {
	const qc = useQueryClient()
	const toast = useToast()
	const online = useRef(new Map<string, boolean>())

	useEffect(() => {
		const name = (id: string) => store.find(id)?.name || 'Una pantalla'
		const timers = new Map<string, ReturnType<typeof setTimeout>>()
		// `vars` puede llegar a ráfagas (un juego): como mucho una recarga por segundo y pantalla
		const refresh = (id: string) => {
			if (timers.has(id)) return
			timers.set(
				id,
				setTimeout(() => {
					timers.delete(id)
					const hw = store.find(id)?.hardwareId
					void qc.invalidateQueries({ queryKey: hw ? ['display', hw] : ['display'] })
					void qc.invalidateQueries({ queryKey: ['shared-view', id] })
				}, 1000),
			)
		}
		const off = [
			store.subscribe('*', 'snapshot', ({ displays }) => {
				online.current = new Map(displays.map((d) => [d.id, d.online]))
				// Solo si la lista que tenemos ya no cuadra (algo pasó mientras no oíamos)
				const known = qc.getQueryData<{ id: string }[]>(['displays'])
				if (known && (known.length !== displays.length || known.some((k) => !displays.some((d) => d.id === k.id))))
					void qc.invalidateQueries({ queryKey: ['displays'] })
				void qc.invalidateQueries({ queryKey: ['display'] })
			}),
			store.subscribe('*', 'presence', (p) => {
				const was = online.current.get(p.displayId)
				online.current.set(p.displayId, p.online)
				if (was === p.online) return
				toast({
					kind: p.online ? 'success' : 'warn',
					text: `${name(p.displayId)} ${p.online ? 'se ha conectado' : 'se ha desconectado'}`,
				})
			}),
			store.subscribe('*', 'alert', (a) =>
				toast({ kind: a.level === 'info' ? 'info' : a.level, title: name(a.displayId), text: a.msg }),
			),
			store.subscribe('*', 'template', (e) => refresh(e.displayId)),
			store.subscribe('*', 'vars', (e) => refresh(e.displayId)),
			store.subscribe('*', 'claimed', () => void qc.invalidateQueries({ queryKey: ['displays'] })),
			store.subscribe('*', 'deleted', (e) => {
				online.current.delete(e.displayId)
				void qc.invalidateQueries({ queryKey: ['displays'] })
			}),
		]
		return () => {
			off.forEach((f) => f())
			timers.forEach(clearTimeout)
		}
	}, [store, qc, toast])
	return null
}

export type UseLive = {
	store: LiveStore
	/** `live` solo con enlace y snapshot fresco; todo lo demás es `reconnecting` */
	connection: Connection
	/** el estado fino: `idle` | `connecting` | `live` | `reconnecting` (el aviso «Sin conexión con el servidor» solo sale en este último) */
	status: LiveStatus
	/** ya hay datos frescos de las pantallas */
	ready: boolean
	displays: LiveDisplayState[]
	find: LiveStore['find']
	subscribe: LiveStore['subscribe']
}

export function useLive(): UseLive {
	const store = useContext(Ctx)
	const s = useSyncExternalStore(store.listen, store.getSnapshot)
	return {
		store,
		connection: s.connection,
		status: s.status,
		ready: s.ready,
		displays: Object.values(s.displays),
		find: store.find.bind(store),
		subscribe: store.subscribe.bind(store),
	}
}

/** La pantalla en vivo por su id o por su md-…; `undefined` si el flujo aún no la conoce */
export function useLiveDisplay(key: string | undefined): LiveDisplayState | undefined {
	const store = useContext(Ctx)
	return useSyncExternalStore(store.listen, () => store.find(key))
}

/** Recibe los eventos de una pantalla (`'*'` = de todas) mientras el componente esté montado */
export function useLiveEvents<T extends LiveEventType>(
	key: string | undefined,
	type: T,
	cb: (data: LiveEvents[T]) => void,
) {
	const store = useContext(Ctx)
	const last = useRef(cb)
	last.current = cb
	useEffect(() => {
		if (!key) return
		return store.subscribe(key, type, (d) => last.current(d))
	}, [store, key, type])
}
