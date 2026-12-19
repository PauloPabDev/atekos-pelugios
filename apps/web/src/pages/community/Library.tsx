import { useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { PublishInput, type LibraryDetail, type LibraryItem } from '@atekos/shared'
import type { TemplateV2 } from '@atekos/shared/v2'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { Status } from '../../components/Status'
import { EmptyState, Loading, PageHeader } from '../../components/ui'
import { useTitle } from '../../hooks/useTitle'
import { EnginePreview } from '../display/EnginePreview'
import { BLANK } from '../display/studio/model'
import { Editor, EXAMPLES } from '../display/studio/Editor'
import { CommunityTabs, NO_DEVICE, Thumb } from './common'

export function Library() {
	useTitle('Mi biblioteca')
	const qc = useQueryClient()
	const navigate = useNavigate()
	const list = useQuery({ queryKey: ['library'], queryFn: api.listLibrary })
	const add = useMutation({
		mutationFn: api.addToLibrary,
		onSuccess: async (item) => {
			await qc.invalidateQueries({ queryKey: ['library'] })
			navigate(`/plantillas/${item.id}`)
		},
	})

	return (
		<div className="space-y-4">
			<CommunityTabs />
			<PageHeader
				title="Mi biblioteca"
				description="Tus escenas, con o sin pantalla. Envíalas a la que quieras o publícalas."
			/>
			<label className="field max-w-xs">
				<span className="sr-only">Nueva escena desde</span>
				<select
					value=""
					disabled={add.isPending}
					onChange={(e) => {
						const name = e.target.value
						add.mutate({
							template: name === 'blank' ? BLANK : EXAMPLES[name],
							title: name === 'blank' ? 'Nueva' : name,
						})
					}}
				>
					<option value="" disabled>
						Nueva escena desde…
					</option>
					<option value="blank">En blanco</option>
					{Object.keys(EXAMPLES).map((name) => (
						<option key={name} value={name}>
							Ejemplo: {name}
						</option>
					))}
				</select>
			</label>
			<Problems lines={[...api.errorLines(list.error), ...api.errorLines(add.error)]} />
			{list.isPending && <Loading />}
			{list.data?.length === 0 && (
				<EmptyState icon="cube" title="Tu biblioteca está vacía">
					Empieza desde un ejemplo o instala una de la{' '}
					<Link className="link" to="/galeria">
						galería
					</Link>
					.
				</EmptyState>
			)}
			<ul className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3">
				{list.data?.map((item) => (
					<LibraryCard key={item.id} item={item} />
				))}
			</ul>
		</div>
	)
}

const hasImages = (t: TemplateV2) => t.layers.some((l) => l.items.some((e) => e.type === 'image'))

function LibraryCard({ item }: { item: LibraryItem }) {
	const detail = useQuery({
		queryKey: ['library-item', item.id],
		queryFn: () => api.getLibraryItem(item.id),
		enabled: hasImages(item.template),
	})
	return (
		<li>
			<Link to={`/plantillas/${item.id}`} className="card flex h-full flex-col gap-2 p-2.5 hover:border-line-strong">
				<Thumb template={item.template} assets={detail.data?.assets} label={`Vista de ${item.title}`} />
				<span className="truncate font-medium text-fg">{item.title}</span>
			</Link>
		</li>
	)
}

export function LibraryItemPage() {
	const { itemId = '' } = useParams()
	const query = useQuery({
		queryKey: ['library-item', itemId],
		queryFn: () => api.getLibraryItem(itemId),
		retry: false,
	})
	useTitle(query.data?.title ?? 'Mi biblioteca')
	return (
		<div className="space-y-4">
			<CommunityTabs />
			{query.isPending && <Loading />}
			<Problems lines={api.errorLines(query.error)} />
			{query.data && <Item key={itemId} item={query.data} />}
		</div>
	)
}

function Item({ item }: { item: LibraryDetail }) {
	const qc = useQueryClient()
	const navigate = useNavigate()
	// ?tab=editar llega desde «Remezclar» en la galería
	const [params] = useSearchParams()
	const [tab, setTab] = useState<'usar' | 'editar' | 'publicar'>(() => {
		const t = params.get('tab')
		return t === 'editar' || t === 'publicar' ? t : 'usar'
	})
	const [confirming, setConfirming] = useState(false)
	const remove = useMutation({
		mutationFn: () => api.deleteLibraryItem(item.id),
		onSuccess: async () => {
			await qc.invalidateQueries({ queryKey: ['library'] })
			navigate('/plantillas')
		},
	})

	return (
		<>
			<PageHeader
				title={item.title}
				actions={
					confirming ? (
						<>
							<span className="text-sm">¿Borrar de tu biblioteca?</span>
							<button type="button" className="btn btn-danger" onClick={() => remove.mutate()}>
								Sí, borrar
							</button>
							<button type="button" className="btn btn-secondary" onClick={() => setConfirming(false)}>
								Cancelar
							</button>
						</>
					) : (
						<button type="button" className="btn btn-ghost" onClick={() => setConfirming(true)}>
							Borrar…
						</button>
					)
				}
			/>
			<Problems lines={api.errorLines(remove.error)} />
			<div className="flex flex-wrap gap-1" role="group" aria-label="Qué hacer">
				{(['usar', 'editar', 'publicar'] as const).map((t) => (
					<button
						key={t}
						type="button"
						className={tab === t ? 'btn btn-primary' : 'btn btn-secondary'}
						aria-pressed={tab === t}
						onClick={() => setTab(t)}
					>
						{{ usar: 'Probar y usar', editar: 'Editar', publicar: 'Publicar' }[t]}
					</button>
				))}
			</div>
			{tab === 'usar' && <Use item={item} />}
			{tab === 'editar' && <Edit item={item} />}
			{tab === 'publicar' && <Publish item={item} />}
		</>
	)
}

const NO_VARS = {}
const NO_META: api.AssetMeta[] = []

function Use({ item }: { item: LibraryDetail }) {
	const displays = useQuery({ queryKey: ['displays'], queryFn: api.listDisplays })
	const screens = displays.data?.filter((d) => d.protocol === 2) ?? []
	const [target, setTarget] = useState('')
	const deviceId = target || screens[0]?.deviceId
	const apply = useMutation({ mutationFn: () => api.applyLibraryItem(item.id, deviceId!) })

	return (
		<div className="space-y-4">
			<EnginePreview
				deviceId={NO_DEVICE}
				template={item.template}
				vars={NO_VARS}
				assets={NO_META}
				data={item.assets}
				zoom={1}
				controls
			/>
			<div className="card flex flex-wrap items-end justify-center gap-3 p-4">
				{screens.length ? (
					<>
						<label className="field">
							Pantalla
							<select value={deviceId} onChange={(e) => setTarget(e.target.value)}>
								{screens.map((d) => (
									<option key={d.deviceId} value={d.deviceId}>
										{d.name}
									</option>
								))}
							</select>
						</label>
						<button type="button" className="btn btn-primary" onClick={() => apply.mutate()} disabled={apply.isPending}>
							Enviar a la pantalla
						</button>
						<Status m={apply} text={`Enviada como «${apply.data?.templateId}».`} />
					</>
				) : (
					<p className="text-sm text-fg-muted">
						Aún no tienes pantalla. La escena queda aquí guardada para cuando la conectes en{' '}
						<Link className="link" to="/displays">
							Pantallas
						</Link>
						.
					</p>
				)}
				<Problems lines={api.errorLines(apply.error)} />
			</div>
		</div>
	)
}

// El editor de siempre, sin pantalla detrás
function Edit({ item }: { item: LibraryDetail }) {
	const qc = useQueryClient()
	const standIn = useMemo(
		() =>
			({
				deviceId: NO_DEVICE,
				online: true,
				template: item.template,
				templates: [],
				vars: {},
				assets: Object.entries(item.assets).map(([id, a]) => ({ ...a, id })),
				info: null,
			}) as unknown as api.DisplayDetailV2,
		[item],
	)
	return (
		<Editor
			d={standIn}
			initial={item.template}
			draftKey={`/plantillas/${item.id}`}
			library={{
				data: item.assets,
				save: async (template) => {
					const saved = await api.patchLibraryItem(item.id, { template })
					qc.setQueryData(['library-item', item.id], saved)
					await qc.invalidateQueries({ queryKey: ['library'] })
				},
			}}
		/>
	)
}

function Publish({ item }: { item: LibraryDetail }) {
	const qc = useQueryClient()
	// Si ya la publicaste, el formulario parte de lo publicado; si es de otra persona, saldrá como remezcla
	const source = useQuery({
		queryKey: ['publication', item.publicationId],
		queryFn: () => api.getPublication(item.publicationId!),
		enabled: !!item.publicationId,
		retry: false,
	})
	const skills = useQuery({ queryKey: ['skills'], queryFn: api.listSkills, staleTime: Infinity })
	const [invalid, setInvalid] = useState<string[]>([])
	const send = useMutation({
		mutationFn: api.publish,
		onSuccess: async (p) => {
			qc.setQueryData(['publication', p.id], p)
			await Promise.all([
				qc.invalidateQueries({ queryKey: ['gallery'] }),
				qc.invalidateQueries({ queryKey: ['library-item', item.id] }),
			])
		},
	})
	if (item.publicationId && source.isPending) return <Loading />
	const mine = source.data?.mine ? source.data : undefined

	const onSubmit = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault()
		const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
		const input = {
			...f,
			libraryId: item.id,
			tags: f
				.tags!.split(',')
				.map((t) => t.trim())
				.filter(Boolean),
			githubUrl: f.githubUrl || null,
			skill: f.skill || null,
		} as PublishInput
		const r = PublishInput.safeParse(input)
		setInvalid(r.success ? [] : api.issueLines(r.error.issues))
		if (r.success) send.mutate(input)
	}

	return (
		<form className="card space-y-4 p-4 sm:p-5" onSubmit={onSubmit}>
			<p className="alert alert-info">
				Se hará público: la escena con sus textos e imágenes, tu nombre de usuario y lo que escribas aquí, con licencia
				CC BY 4.0. No se publican tus datos en vivo, constantes ni tokens.
				{source.data && !mine && ` Saldrá como remezcla de «${source.data.title}» de ${source.data.author}.`}
			</p>
			<label className="field">
				Título
				<input name="title" required maxLength={60} defaultValue={mine?.title ?? item.title} />
			</label>
			<label className="field">
				Descripción
				<textarea name="description" rows={3} maxLength={2000} defaultValue={mine?.description} />
			</label>
			<label className="field">
				Cómo está hecha
				<textarea name="howto" rows={5} maxLength={2000} defaultValue={mine?.howto} />
			</label>
			<label className="field">
				Etiquetas, separadas por comas (máximo 5)
				<input name="tags" defaultValue={mine?.tags.join(', ')} />
			</label>
			<label className="field">
				Enlace a GitHub (opcional)
				<input name="githubUrl" type="url" placeholder="https://github.com/…" defaultValue={mine?.githubUrl ?? ''} />
			</label>
			<label className="field">
				Guía que usaste (opcional)
				<select name="skill" key={skills.data ? 'listas' : 'cargando'} defaultValue={mine?.skill ?? ''}>
					<option value="">Ninguna</option>
					{skills.data?.map((s) => (
						<option key={s.name} value={s.name}>
							{s.title}
						</option>
					))}
				</select>
			</label>
			<Problems lines={[...invalid, ...api.errorLines(send.error)]} />
			<div className="flex flex-wrap items-center justify-end gap-3">
				{send.data && (
					<p role="status" className="mr-auto text-sm">
						{send.data.status === 'published'
							? 'Publicada.'
							: 'Enviada a revisión: la primera publicación de cada cuenta la aprueba un administrador antes de salir en la galería.'}{' '}
						<Link className="link" to={`/galeria/${send.data.id}`}>
							Verla
						</Link>
					</p>
				)}
				<button className="btn btn-primary" disabled={send.isPending} aria-busy={send.isPending}>
					{mine ? 'Actualizar publicación' : 'Publicar'}
				</button>
			</div>
		</form>
	)
}
