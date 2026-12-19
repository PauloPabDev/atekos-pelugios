import type { FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Navigate } from 'react-router'
import type { Plaza, Publication, Review } from '@atekos/shared'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { Loading, PageHeader } from '../../components/ui'
import { useTitle } from '../../hooks/useTitle'
import { fullDate } from '../../labels'
import { CommunityTabs, useMe } from './common'
import { EXAMPLES } from '../display/studio/Editor'
import { Cards } from './Gallery'

const KIND = { publicacion: 'publicó', remezcla: 'remezcló', comentario: 'comentó' }

export function PlazaPage() {
	useTitle('Plaza')
	const me = useMe()
	// La API ya responde 404 a quien no es admin; esto solo evita una página de errores
	if (me && !me.admin) return <Navigate to="/galeria" replace />
	return <Admin />
}

// Todas las acciones de la Plaza: hacer y volver a leer
function useAct() {
	const qc = useQueryClient()
	return useMutation({
		mutationFn: (fn: () => Promise<unknown>) => fn(),
		onSuccess: () =>
			qc.invalidateQueries({ predicate: (q) => ['plaza', 'review', 'gallery'].includes(String(q.queryKey[0])) }),
	})
}

function Admin() {
	const plaza = useQuery({ queryKey: ['plaza'], queryFn: api.getPlaza })
	const review = useQuery({ queryKey: ['review'], queryFn: api.getReview })
	const skills = useQuery({ queryKey: ['skills'], queryFn: api.listSkills, staleTime: Infinity })
	const act = useAct()
	const run = (fn: () => Promise<unknown>) => act.mutate(fn)

	return (
		<div className="space-y-4">
			<CommunityTabs />
			<PageHeader title="Plaza" description="Solo la ven los administradores: aún no está aprobada para el público." />
			<Problems
				lines={[...api.errorLines(plaza.error), ...api.errorLines(review.error), ...api.errorLines(act.error)]}
			/>
			{(plaza.isPending || review.isPending) && <Loading />}
			{review.data && <Moderation data={review.data} run={run} />}
			<Officials run={run} />
			{plaza.data && <Sections data={plaza.data} run={run} />}
			<section className="card p-4">
				<h2>Aprende</h2>
				<ul className="mt-2 divide-y divide-line">
					{skills.data?.map((s) => (
						<li key={s.name} className="py-2 text-sm">
							<a className="link" href={`/api/v1/skills/${s.name}`} target="_blank">
								{s.title}
							</a>
							<p className="text-fg-muted">{s.description}</p>
						</li>
					))}
				</ul>
			</section>
		</div>
	)
}

type Run = (fn: () => Promise<unknown>) => void

const OFFICIAL_TITLES: Record<string, string> = {
	reloj: 'Reloj',
	pomodoro: 'Pomodoro',
	flappy: 'Flappy',
	mascota: 'Mascota',
	tablero: 'Tablero',
	orbita: 'Órbita',
	ventas: 'Ventas del día',
	mensaje: 'Mensaje',
	bici: 'Bici',
	capas: 'Capas',
	cartel: 'Cartel',
	chat: 'Chat',
}

// Para no abrir la galería vacía: los ejemplos de Atekos, publicados por un administrador, salen con sello «Oficial»
function Officials({ run }: { run: Run }) {
	const mine = useQuery({ queryKey: ['gallery', 'mine-officials'], queryFn: () => api.listGallery({ mine: 'true' }) })
	const done = new Set(mine.data?.map((p) => p.title))
	const publish = (name: string, title: string) => async () => {
		const item = await api.addToLibrary({ title, template: EXAMPLES[name] })
		await api.publish({ libraryId: item.id, title, tags: ['ejemplo'] })
	}
	return (
		<section className="card space-y-3 p-4" aria-labelledby="oficiales">
			<h2 id="oficiales">Plantillas oficiales</h2>
			<p className="text-sm text-fg-muted">
				Publica los ejemplos de Atekos para que la galería no arranque vacía. Después puedes añadirles descripción y
				«cómo está hecha» desde tu biblioteca.
			</p>
			<ul className="flex flex-wrap gap-2">
				{Object.entries(OFFICIAL_TITLES).map(([name, title]) => (
					<li key={name}>
						{done.has(title) ? (
							<span className="badge">{title}: publicada</span>
						) : (
							<button
								type="button"
								className="btn btn-secondary"
								disabled={mine.isPending}
								onClick={() => run(publish(name, title))}
							>
								Publicar «{title}»
							</button>
						)}
					</li>
				))}
			</ul>
		</section>
	)
}

function Moderation({ data, run }: { data: Review; run: Run }) {
	return (
		<section className="card space-y-4 p-4" aria-labelledby="revision">
			<h2 id="revision">Revisión</h2>
			{!data.pending.length && !data.reports.length && <p className="text-sm text-fg-muted">Nada pendiente.</p>}
			{data.pending.map((p: Publication) => (
				<div key={p.id} className="space-y-2">
					<Cards items={[p]} />
					<div className="flex gap-2">
						<button
							type="button"
							className="btn btn-primary"
							onClick={() => run(() => api.reviewPublication(p.id, 'published'))}
						>
							Aprobar «{p.title}»
						</button>
						<button
							type="button"
							className="btn btn-ghost"
							onClick={() => run(() => api.reviewPublication(p.id, 'hidden'))}
						>
							Rechazar
						</button>
					</div>
				</div>
			))}
			<ul className="divide-y divide-line">
				{data.reports.map((r) => (
					<li key={r.id} className="space-y-1 py-2 text-sm">
						<p>
							<Link className="link" to={`/galeria/${r.publicationId}`}>
								{r.title}
							</Link>{' '}
							de {r.author}: {r.reason}
						</p>
						<button
							type="button"
							className="btn btn-ghost"
							onClick={() => run(() => api.reviewPublication(r.publicationId, 'hidden'))}
						>
							Retirar publicación
						</button>
						<button type="button" className="btn btn-ghost" onClick={() => run(() => api.resolveReport(r.id))}>
							Cerrar reporte
						</button>
					</li>
				))}
			</ul>
		</section>
	)
}

function Sections({ data, run }: { data: Plaza; run: Run }) {
	const gallery = useQuery({ queryKey: ['gallery', 'plaza'], queryFn: () => api.listGallery({}) })
	const submit = (fn: (f: FormData) => Promise<unknown>) => (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault()
		const form = new FormData(e.currentTarget)
		e.currentTarget.reset()
		run(() => fn(form))
	}
	const text = (f: FormData, key: string) => String(f.get(key) ?? '')

	return (
		<div className="grid gap-4 lg:grid-cols-2 lg:items-start">
			<section className="card space-y-3 p-4">
				<h2>Retos</h2>
				{data.challenges.map((c) => (
					<div key={c.id} className="text-sm">
						<p>
							<b>{c.title}</b> · cierra {fullDate(c.endsAt)}
						</p>
						{c.description && <p>{c.description}</p>}
						<Link className="link" to={`/galeria?tag=${encodeURIComponent(c.tag)}`}>
							{c.entries} participaciones con «{c.tag}»
						</Link>
						<button type="button" className="btn btn-ghost" onClick={() => run(() => api.deleteChallenge(c.id))}>
							Borrar reto
						</button>
					</div>
				))}
				<details>
					<summary>Nuevo reto</summary>
					<form
						className="space-y-2"
						onSubmit={submit((f) =>
							api.createChallenge({
								title: text(f, 'title'),
								description: text(f, 'description'),
								tag: text(f, 'tag'),
								endsAt: new Date(`${text(f, 'endsAt')}T23:59:00`).toISOString(),
							}),
						)}
					>
						<label className="field">
							Título
							<input name="title" required maxLength={60} />
						</label>
						<label className="field">
							Descripción
							<input name="description" maxLength={2000} />
						</label>
						<label className="field">
							Etiqueta
							<input name="tag" required maxLength={24} pattern="[a-z0-9][a-z0-9\-]*" placeholder="reto-reloj" />
						</label>
						<label className="field">
							Cierra el
							<input name="endsAt" type="date" required />
						</label>
						<button className="btn btn-secondary">Crear reto</button>
					</form>
				</details>
			</section>

			<section className="card space-y-3 p-4">
				<h2>Colecciones</h2>
				{data.collections.map((c) => (
					<div key={c.id} className="text-sm">
						<p>
							<b>{c.title}</b> {c.description}
						</p>
						<p className="flex flex-wrap gap-2">
							{c.items.map((i) => (
								<Link key={i.id} className="link" to={`/galeria/${i.id}`}>
									{i.title}
								</Link>
							))}
						</p>
						<button type="button" className="btn btn-ghost" onClick={() => run(() => api.deleteCollection(c.id))}>
							Borrar colección
						</button>
					</div>
				))}
				<details>
					<summary>Nueva colección</summary>
					<form
						className="space-y-2"
						onSubmit={submit((f) =>
							api.createCollection({
								title: text(f, 'title'),
								description: text(f, 'description'),
								publicationIds: f.getAll('id').map(String),
							}),
						)}
					>
						<label className="field">
							Título
							<input name="title" required maxLength={60} />
						</label>
						<label className="field">
							Descripción
							<input name="description" maxLength={2000} />
						</label>
						<fieldset>
							<legend>Publicaciones</legend>
							{gallery.data?.map((p) => (
								<label key={p.id} className="check">
									<input type="checkbox" name="id" value={p.id} />
									{p.title}
								</label>
							))}
						</fieldset>
						<button className="btn btn-secondary">Crear colección</button>
					</form>
				</details>
			</section>

			<section className="card p-4">
				<h2>Actividad</h2>
				<ul className="mt-2 divide-y divide-line">
					{data.activity.map((a, i) => (
						<li key={i} className="py-2 text-sm">
							<b>{a.author}</b> {KIND[a.kind]}{' '}
							<Link className="link" to={`/galeria/${a.publicationId}`}>
								{a.title}
							</Link>
							<span className="text-fg-muted"> · {fullDate(a.at)}</span>
						</li>
					))}
				</ul>
			</section>

			<section className="card p-4">
				<h2>Creadores</h2>
				<ul className="mt-2 divide-y divide-line">
					{data.creators.map((c) => (
						<li key={c.id} className="flex items-center gap-2 py-2 text-sm">
							<span className="min-w-0 flex-1">
								<b>{c.username}</b> · {c.templates} escenas · ♥ {c.likes} · {c.downloads} descargas
							</span>
							<button
								type="button"
								className="btn btn-secondary"
								aria-pressed={c.followed}
								onClick={() => run(() => api.follow(c.id, !c.followed))}
							>
								{c.followed ? 'Siguiendo' : 'Seguir'}
							</button>
						</li>
					))}
				</ul>
			</section>
		</div>
	)
}
