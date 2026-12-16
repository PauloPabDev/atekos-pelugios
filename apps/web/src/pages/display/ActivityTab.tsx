import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { EmptyState, Loading } from '../../components/ui'
import { useLiveEvents } from '../../hooks/useLive'
import { fullDate, groupByDay } from '../../labels'
import { Segmented } from '../schedules/Segmented'
import { alertTitle, LEVEL_BADGE, LEVEL_CLASS, LEVEL_LABEL, type Level } from './alerts'
import { listActivity, type ActivityRow, type Scalar } from './client'
import type { D } from './DisplayLayout'

type Filter = 'all' | 'event' | 'alert'
type Item =
	| { key: string; ts: string; kind: 'event'; name: string; data: Record<string, Scalar> }
	| { key: string; ts: string; kind: 'alert'; code: string; level: Level; msg: string; data: Record<string, Scalar>; id?: number }
	| { key: string; ts: string; kind: 'presence'; online: boolean; reason?: string | undefined }

const WHY: Record<string, string> = {
	closed: 'La pantalla cerró la conexión.',
	timeout: 'Dejó de responder.',
	replaced: 'Se abrió otra conexión de la misma pantalla.',
	revoked: 'Se quitó su acceso.',
}

const fromRow = (r: ActivityRow): Item =>
	r.kind === 'alert'
		? { key: `a${r.id}${r.ts}`, ts: r.ts, kind: 'alert', code: r.code, level: r.level, msg: r.msg, data: r.data, id: r.id }
		: { key: `e${r.id}${r.ts}`, ts: r.ts, kind: 'event', name: r.name, data: r.data }

const data = (d: Record<string, Scalar>) =>
	Object.entries(d)
		.map(([k, v]) => `${k}: ${v}`)
		.join(' · ')

export function ActivityTab({ d }: { d: D }) {
	const [filter, setFilter] = useState<Filter>('all')
	const key = ['display', d.deviceId, 'activity', filter]
	const history = useQuery({ queryKey: key, queryFn: () => listActivity(d.deviceId, filter), staleTime: 30_000 })
	// Lo que llega mientras se mira, al instante; cuando el historial se recarga, ya viene en él
	const [fresh, setFresh] = useState<Item[]>([])
	const [presence, setPresence] = useState<Item[]>([])
	const n = useRef(0)
	useEffect(() => setFresh([]), [history.dataUpdatedAt])
	const refetch = useRef<ReturnType<typeof setTimeout>>(undefined)
	const later = () => {
		clearTimeout(refetch.current)
		refetch.current = setTimeout(() => void history.refetch(), 3000)
	}
	useEffect(() => () => clearTimeout(refetch.current), [])

	useLiveEvents(d.deviceId, 'event', (e) => {
		setFresh((l) => [{ key: `ve${n.current++}`, ts: e.at, kind: 'event', name: e.name, data: e.data }, ...l])
		later()
	})
	useLiveEvents(d.deviceId, 'alert', (a) => {
		setFresh((l) => [{ key: `va${n.current++}`, ts: a.at, kind: 'alert', code: a.code, level: a.level, msg: a.msg, data: a.data ?? {} }, ...l])
		later()
	})
	useLiveEvents(d.deviceId, 'presence', (p) =>
		setPresence((l) => [{ key: `vp${n.current++}`, ts: p.at, kind: 'presence' as const, online: p.online, reason: p.reason }, ...l])
	)

	const items = [
		...fresh,
		...(filter === 'all' ? presence : []),
		...(history.data?.map(fromRow) ?? []),
	]
		.filter((i) => filter === 'all' || i.kind === filter)
		.sort((a, b) => b.ts.localeCompare(a.ts))

	return (
		<section aria-labelledby="actividad" className="space-y-4">
			<div className="flex flex-wrap items-end justify-between gap-3">
				<div>
					<h2 id="actividad">Actividad</h2>
					<p className="mt-1 text-sm text-fg-muted">
						Lo que manda la pantalla (eventos), sus avisos y cuándo se conecta o se desconecta. Se actualiza solo.
					</p>
				</div>
				<Segmented
					legend="Mostrar"
					value={filter}
					onChange={setFilter}
					options={[
						['all', 'Todo'],
						['event', 'Eventos'],
						['alert', 'Alertas'],
					]}
				/>
			</div>
			{history.isPending && <Loading />}
			{history.error && <Problems lines={['No se pudo cargar la actividad.', ...api.errorLines(history.error)]} />}
			{history.data && items.length === 0 && (
				<EmptyState icon="alert" title={filter === 'alert' ? 'Sin alertas' : 'Sin actividad todavía'}>
					{filter === 'alert'
						? 'Aquí salen los avisos de la pantalla: señal débil, poca memoria o los que mande tu plantilla.'
						: 'Aparece cuando la plantilla manda un evento, la pantalla avisa de algo o se conecta.'}
				</EmptyState>
			)}
			{groupByDay(items, (i) => i.ts).map((g) => (
				<div key={g.day}>
					<h3 className="mb-2 text-sm font-medium text-fg-muted">{g.label}</h3>
					<ol className="space-y-2" aria-label={g.label}>
						{g.items.map((i) => (
							<Row key={i.key} i={i} />
						))}
					</ol>
				</div>
			))}
		</section>
	)
}

function Row({ i }: { i: Item }) {
	const time = (
		<time className="text-xs text-fg-subtle" dateTime={i.ts}>
			{fullDate(i.ts)}
		</time>
	)
	if (i.kind === 'alert')
		return (
			<li className={`rounded-lg border px-4 py-3 ${LEVEL_CLASS[i.level]}`}>
				<div className="flex flex-wrap items-center gap-2">
					<span className={LEVEL_BADGE[i.level]}>{LEVEL_LABEL[i.level]}</span>
					<p className="text-sm font-medium text-fg">{alertTitle(i.code)}</p>
				</div>
				{i.msg && <p className="mt-1 text-sm break-words text-fg-muted">{i.msg}</p>}
				<p className="mt-1">{time}</p>
				<AlertDetail i={i} />
			</li>
		)
	if (i.kind === 'presence')
		return (
			<li className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-4 py-3">
				<span className={i.online ? 'dot dot-live' : 'dot'} aria-hidden="true" />
				<p className="text-sm font-medium text-fg">{i.online ? 'La pantalla se conectó' : 'La pantalla se desconectó'}</p>
				{!i.online && i.reason && <p className="text-sm text-fg-muted">{WHY[i.reason] ?? ''}</p>}
				<span className="ml-auto">{time}</span>
			</li>
		)
	return (
		<li className="rounded-lg border border-line bg-surface px-4 py-3">
			<p className="text-sm font-medium break-words text-fg">
				Evento «{i.name}»
			</p>
			{Object.keys(i.data).length > 0 && <p className="mt-0.5 text-sm break-words text-fg-muted">{data(i.data)}</p>}
			<p className="mt-1">{time}</p>
		</li>
	)
}

// Lo que la pantalla mandó, sin traducir: hora de llegada con segundos, hora de la placa y cada dato
function AlertDetail({ i }: { i: Extract<Item, { kind: 'alert' }> }) {
	const { up, at, ...rest } = i.data
	const sent = { type: 'alert', ...(i.id !== undefined && { id: i.id }), code: i.code, level: i.level, msg: i.msg, data: i.data }
	const rows: [string, string][] = [
		['Código', i.code],
		['Llegó al servidor', fullDate(i.ts)],
		...(typeof at === 'number' ? [['Hora de la pantalla', fullDate(new Date(at * 1000).toISOString())] as [string, string]] : []),
		...(typeof up === 'number' ? [['Encendida desde hace', `${Math.floor(up / 60)} min ${up % 60} s`] as [string, string]] : []),
		...Object.entries(rest).map(([k, v]): [string, string] => [k, String(v)]),
	]
	return (
		<details className="mt-2 text-sm">
			<summary className="cursor-pointer text-fg-muted">Ver detalle</summary>
			<dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
				{rows.map(([k, v]) => (
					<div key={k} className="contents">
						<dt className="text-fg-subtle">{k}</dt>
						<dd className="break-words text-fg">{v}</dd>
					</div>
				))}
			</dl>
			<p className="mt-2 text-xs text-fg-subtle">Mensaje tal como llegó</p>
			<pre className="mt-1 overflow-x-auto rounded bg-surface p-2 text-xs">{JSON.stringify(sent, null, 2)}</pre>
		</details>
	)
}
