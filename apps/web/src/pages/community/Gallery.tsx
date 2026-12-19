import { useDeferredValue, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import type { Publication, PublicationDetail } from '@atekos/shared'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { Status } from '../../components/Status'
import { EmptyState, Loading, PageHeader } from '../../components/ui'
import { useTitle } from '../../hooks/useTitle'
import { fullDate } from '../../labels'
import { EnginePreview } from '../display/EnginePreview'
import { CommunityTabs, NO_DEVICE, Thumb, useMe } from './common'

const SORTS = [
	['recientes', 'Recientes'],
	['likes', 'Más gustadas'],
	['descargas', 'Más descargadas'],
	['uso', 'Más usadas ahora'],
] as const
const PAGE = 24

const counts = (p: Publication) => `♥ ${p.likes} · ${p.downloads} descargas · ${p.inUse} en uso`

export function PublicationCard({ p }: { p: Publication }) {
	// las imágenes solo se piden si la escena las tiene
	const detail = useQuery({
		queryKey: ['publication', p.id],
		queryFn: () => api.getPublication(p.id),
		enabled: p.hasAssets,
	})
	return (
		<li>
			<Link to={`/galeria/${p.id}`} className="card flex h-full flex-col gap-2 p-2.5 hover:border-line-strong">
				<Thumb template={p.template} assets={detail.data?.assets} label={`Vista de ${p.title}`} />
				<span className="flex min-w-0 items-center gap-1.5">
					<span className="truncate font-medium text-fg">{p.title}</span>
					{p.official && <span className="badge shrink-0">Oficial</span>}
				</span>
				<span className="text-xs text-fg-muted">
					por {p.author} · {counts(p)}
				</span>
				{p.status !== 'published' && (
					<span className="badge self-start">{p.status === 'pending' ? 'En revisión' : 'Retirada'}</span>
				)}
				{p.hidden && <span className="badge self-start">Oculta</span>}
			</Link>
		</li>
	)
}

export const Cards = ({ items }: { items: Publication[] }) => (
	<ul className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3">
		{items.map((p) => (
			<PublicationCard key={p.id} p={p} />
		))}
	</ul>
)

export function Gallery() {
	useTitle('Galería')
	const me = useMe()
	const [params, setParams] = useSearchParams()
	const q = params.get('q') ?? ''
	const tag = params.get('tag') ?? ''
	const sort = params.get('sort') ?? 'recientes'
	const mine = params.get('mine') === 'true'
	const liked = params.get('liked') === 'true'
	const [page, setPage] = useState(0)
	const search = useDeferredValue(q)
	const list = useQuery({
		queryKey: ['gallery', search, tag, sort, mine, liked, page],
		queryFn: () =>
			api.listGallery({
				...(search && { q: search }),
				...(tag && { tag }),
				sort,
				...(mine && { mine: 'true' }),
				...(liked && { liked: 'true' }),
				offset: page * PAGE,
			}),
		placeholderData: (prev) => prev,
	})
	const set = (key: string, value: string) => {
		setPage(0)
		setParams(
			(old) => {
				if (value) old.set(key, value)
				else old.delete(key)
				return old
			},
			{ replace: true },
		)
	}

	return (
		<div className="space-y-4">
			<CommunityTabs />
			<PageHeader title="Galería" description="Escenas compartidas por la comunidad. Gratis." />
			<div className="flex flex-wrap items-end gap-3">
				<label className="field min-w-0 flex-1 basis-56">
					Buscar
					<input type="search" value={q} maxLength={80} onChange={(e) => set('q', e.target.value)} />
				</label>
				<label className="field">
					Ordenar
					<select value={sort} onChange={(e) => set('sort', e.target.value)}>
						{SORTS.map(([value, label]) => (
							<option key={value} value={value}>
								{label}
							</option>
						))}
					</select>
				</label>
				{me && (
					<label className="check">
						<input type="checkbox" checked={mine} onChange={(e) => set('mine', e.target.checked ? 'true' : '')} />
						Solo mis publicaciones
					</label>
				)}
				{me && (
					<label className="check">
						<input type="checkbox" checked={liked} onChange={(e) => set('liked', e.target.checked ? 'true' : '')} />
						Mis favoritas
					</label>
				)}
				{tag && (
					<button type="button" className="btn btn-secondary" onClick={() => set('tag', '')}>
						Quitar «{tag}»
					</button>
				)}
			</div>
			<Problems lines={api.errorLines(list.error)} />
			{list.isPending && <Loading />}
			{list.data?.length === 0 && (
				<EmptyState icon="search" title="No hay escenas con esa búsqueda">
					Prueba otra palabra, o publica la primera desde tu biblioteca.
				</EmptyState>
			)}
			{list.data && <Cards items={list.data} />}
			<div className="flex justify-center gap-2">
				{page > 0 && (
					<button type="button" className="btn btn-secondary" onClick={() => setPage(page - 1)}>
						Anteriores
					</button>
				)}
				{list.data?.length === PAGE && (
					<button type="button" className="btn btn-secondary" onClick={() => setPage(page + 1)}>
						Siguientes
					</button>
				)}
			</div>
		</div>
	)
}

export function PublicationPage() {
	const { id = '' } = useParams()
	const query = useQuery({ queryKey: ['publication', id], queryFn: () => api.getPublication(id), retry: false })
	useTitle(query.data?.title ?? 'Galería')
	return (
		<div className="space-y-4">
			<CommunityTabs />
			{query.isPending && <Loading />}
			<Problems lines={api.errorLines(query.error)} />
			{query.data && <Detail key={id} p={query.data} />}
		</div>
	)
}

function Detail({ p }: { p: PublicationDetail }) {
	const me = useMe()
	const qc = useQueryClient()
	const navigate = useNavigate()
	const refresh = () =>
		Promise.all([
			qc.invalidateQueries({ queryKey: ['publication', p.id] }),
			qc.invalidateQueries({ queryKey: ['gallery'] }),
		])
	const like = useMutation({ mutationFn: () => api.likePublication(p.id, !p.liked), onSuccess: refresh })
	const install = useMutation({
		mutationFn: () => api.installPublication(p.id),
		onSuccess: async (item) => {
			await qc.invalidateQueries({ queryKey: ['library'] })
			navigate(`/plantillas/${item.id}`)
		},
	})
	// Remezclar: tu copia editable, que al publicarla dice de quién viene
	const remix = useMutation({
		mutationFn: () => api.installPublication(p.id),
		onSuccess: async (item) => {
			await qc.invalidateQueries({ queryKey: ['library'] })
			navigate(`/plantillas/${item.id}?tab=editar`)
		},
	})
	const hide = useMutation({ mutationFn: () => api.hidePublication(p.id, !p.hidden), onSuccess: refresh })
	const remove = useMutation({
		mutationFn: () => api.deletePublication(p.id),
		onSuccess: async () => {
			await qc.invalidateQueries({ queryKey: ['gallery'] })
			navigate('/galeria')
		},
	})
	const comment = useMutation({ mutationFn: (body: string) => api.addComment(p.id, body), onSuccess: refresh })
	const uncomment = useMutation({ mutationFn: (c: string) => api.deleteComment(p.id, c), onSuccess: refresh })
	const restore = useMutation({ mutationFn: () => api.reviewPublication(p.id, 'published'), onSuccess: refresh })
	const report = useMutation({ mutationFn: (reason: string) => api.reportPublication(p.id, reason) })
	const [confirming, setConfirming] = useState(false)

	const send = (mutate: (text: string) => void) => (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault()
		const form = e.currentTarget
		mutate(String(new FormData(form).get('text')))
		form.reset()
	}
	const login = `/login?next=${encodeURIComponent(`/galeria/${p.id}`)}`

	return (
		<>
			<PageHeader
				title={p.title}
				description={
					<>
						{p.official && <span className="badge mr-1.5">Oficial</span>}
						por {p.author} · {counts(p)} · v{p.version} · {fullDate(p.updatedAt)}
					</>
				}
			/>
			{p.status !== 'published' && (
				<p className="alert alert-info">
					{p.status === 'pending'
						? 'En revisión: solo la ves tú hasta que un administrador la apruebe.'
						: 'Retirada por moderación.'}
				</p>
			)}
			{me?.admin && p.status !== 'published' && (
				<button type="button" className="btn btn-primary" onClick={() => restore.mutate()}>
					Aprobar
				</button>
			)}
			<Problems lines={api.errorLines(restore.error)} />
			<div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
				<div className="space-y-3">
					<EnginePreview
						deviceId={NO_DEVICE}
						template={p.template}
						vars={NO_VARS}
						assets={NO_META}
						data={p.assets}
						controls
					/>
					{me ? (
						<div className="flex flex-wrap justify-center gap-2">
							<button
								type="button"
								className="btn btn-primary"
								onClick={() => install.mutate()}
								disabled={install.isPending}
							>
								Guardar en mi biblioteca
							</button>
							{!p.mine && (
								<button
									type="button"
									className="btn btn-secondary"
									onClick={() => remix.mutate()}
									disabled={remix.isPending}
									title="Haz tu versión: al publicarla saldrá como remezcla, con crédito a quien la hizo"
								>
									Remezclar
								</button>
							)}
							<button
								type="button"
								className="btn btn-secondary"
								aria-pressed={p.liked}
								onClick={() => like.mutate()}
								disabled={like.isPending}
							>
								{p.liked ? '♥ Te gusta' : '♡ Me gusta'}
							</button>
						</div>
					) : (
						<p className="text-center text-sm">
							<Link className="link" to={login}>
								Entra
							</Link>{' '}
							para guardarla, comentar o dar me gusta.
						</p>
					)}
					<Problems
						lines={[...api.errorLines(install.error), ...api.errorLines(remix.error), ...api.errorLines(like.error)]}
					/>
				</div>
				<div className="min-w-0 space-y-4">
					<section className="card space-y-3 p-4">
						{p.description && <p className="break-words whitespace-pre-wrap">{p.description}</p>}
						{p.howto && (
							<div>
								<h2>Cómo está hecha</h2>
								<p className="mt-1 text-sm break-words whitespace-pre-wrap">{p.howto}</p>
							</div>
						)}
						{p.remixOf && (
							<p className="text-sm">
								Remezcla de{' '}
								<Link className="link" to={`/galeria/${p.remixOf.id}`}>
									{p.remixOf.title}
								</Link>{' '}
								de {p.remixOf.author}
							</p>
						)}
						<p className="flex flex-wrap gap-2 text-sm">
							{p.tags.map((t) => (
								<Link key={t} className="badge" to={`/galeria?tag=${encodeURIComponent(t)}`}>
									{t}
								</Link>
							))}
						</p>
						<p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
							{p.githubUrl && (
								<a className="link" href={p.githubUrl} target="_blank" rel="noreferrer noopener nofollow">
									Código en GitHub
								</a>
							)}
							{p.skill && (
								<a className="link" href={`/api/v1/skills/${encodeURIComponent(p.skill)}`} target="_blank">
									Guía «{p.skill}»
								</a>
							)}
							<span className="text-fg-muted">Licencia CC BY 4.0</span>
						</p>
					</section>

					<section className="card space-y-3 p-4" aria-labelledby="comentarios">
						<h2 id="comentarios">Comentarios</h2>
						{p.comments.length === 0 && <p className="text-sm text-fg-muted">Todavía no hay ninguno.</p>}
						<ul className="divide-y divide-line">
							{p.comments.map((c) => (
								<li key={c.id} className="py-2 text-sm">
									<p>
										<b>{c.author}</b> <span className="text-fg-muted">{fullDate(c.createdAt)}</span>
									</p>
									<p className="break-words whitespace-pre-wrap">{c.body}</p>
									{c.canDelete && (
										<button type="button" className="btn btn-ghost" onClick={() => uncomment.mutate(c.id)}>
											Borrar comentario
										</button>
									)}
								</li>
							))}
						</ul>
						{me && (
							<form className="space-y-2" onSubmit={send(comment.mutate)}>
								<label className="field">
									Tu comentario
									<textarea name="text" rows={2} required maxLength={500} />
								</label>
								<button className="btn btn-secondary" disabled={comment.isPending}>
									Comentar
								</button>
								<Problems lines={[...api.errorLines(comment.error), ...api.errorLines(uncomment.error)]} />
							</form>
						)}
					</section>

					{me && p.mine && (
						<section className="card flex flex-wrap items-center gap-2 p-4">
							<button type="button" className="btn btn-secondary" onClick={() => hide.mutate()}>
								{p.hidden ? 'Volver a mostrar' : 'Ocultar de la galería'}
							</button>
							{confirming ? (
								<>
									<span className="text-sm">Se borran sus comentarios y cifras. Las copias instaladas siguen.</span>
									<button type="button" className="btn btn-danger" onClick={() => remove.mutate()}>
										Sí, borrar
									</button>
									<button type="button" className="btn btn-ghost" onClick={() => setConfirming(false)}>
										Cancelar
									</button>
								</>
							) : (
								<button type="button" className="btn btn-ghost" onClick={() => setConfirming(true)}>
									Borrar publicación…
								</button>
							)}
							<Problems lines={[...api.errorLines(hide.error), ...api.errorLines(remove.error)]} />
						</section>
					)}
					{me && !p.mine && (
						<details className="card px-4">
							<summary>Reportar esta publicación</summary>
							<form className="space-y-2 pb-4" onSubmit={send(report.mutate)}>
								<label className="field">
									Qué pasa
									<textarea name="text" rows={2} required minLength={3} maxLength={300} />
								</label>
								<button className="btn btn-secondary" disabled={report.isPending}>
									Enviar reporte
								</button>
								<Status m={report} text="Reporte enviado." />
								<Problems lines={api.errorLines(report.error)} />
							</form>
						</details>
					)}
				</div>
			</div>
		</>
	)
}

// Fijos: el motor se reinicia cuando cambian
const NO_VARS = {}
const NO_META: api.AssetMeta[] = []
