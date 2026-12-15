import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router'
import type { Display } from '@atekos/shared'
import * as api from '../api'
import { useLive } from '../hooks/useLive'
import { useToast } from './Toasts'

// Donde alguien espera a que su pantalla aparezca: ahí, al vincularse, se celebra y se entra en ella
const WAITING = ['/', '/displays', '/anadir']

/** Escucha `claimed` (la placa se vinculó, quizá escaneada desde otro móvil) */
export function ClaimedWatcher() {
	const { store } = useLive()
	const qc = useQueryClient()
	const navigate = useNavigate()
	const toast = useToast()
	const { pathname } = useLocation()
	const [done, setDone] = useState<{ name: string; to: string } | null>(null)

	useEffect(
		() =>
			store.subscribe('*', 'claimed', async (c) => {
				let d: Display | undefined
				try {
					d = (await qc.fetchQuery({ queryKey: ['displays'], queryFn: api.listDisplays, staleTime: 0 })).find(
						(x) => x.id === c.displayId,
					)
				} catch {
					// sin lista, se usa lo que dice el evento
				}
				const to = `/displays/${d?.deviceId ?? c.deviceId}`
				const name = d?.name ?? 'Tu pantalla'
				if (WAITING.includes(pathname)) setDone({ name, to })
				else toast({ kind: 'success', text: `¡${name} está vinculada!`, action: { label: 'Abrir', to } })
			}),
		[store, qc, toast, pathname],
	)

	useEffect(() => {
		if (!done) return
		const t = setTimeout(() => {
			navigate(done.to)
			setDone(null)
		}, 2200)
		return () => clearTimeout(t)
	}, [done, navigate])

	if (!done) return null
	return (
		<div role="status" className="fixed inset-0 z-[60] grid place-items-center bg-canvas/90 px-6 backdrop-blur-sm">
			<div className="flex max-w-xs animate-fade-in flex-col items-center text-center">
				<span className="grid size-20 place-items-center rounded-full bg-success-soft text-success-fg ring-8 ring-success-line/40 motion-safe:animate-[celebrate_600ms_ease-out]">
					<svg
						width="40"
						height="40"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						strokeWidth={2.2}
						strokeLinecap="round"
						strokeLinejoin="round"
						aria-hidden="true"
					>
						<path d="M5 12.5l4.5 4.5L19 7.5" />
					</svg>
				</span>
				<h2 className="mt-5 text-xl">¡Pantalla vinculada!</h2>
				<p className="mt-1 text-fg-muted">{done.name} ya es tuya. Te llevamos a ella…</p>
			</div>
		</div>
	)
}
