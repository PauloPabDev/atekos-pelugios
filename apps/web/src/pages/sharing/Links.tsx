import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link as To } from 'react-router'
import { LINK_KINDS, MAX_LINK_DISPLAYS, type Link, type LinkKind } from '@atekos/shared'
import * as api from '../../api'
import { Icon } from '../../components/Icon'
import { Problems } from '../../components/Problems'
import { EmptyState, Loading, PageHeader, Switch } from '../../components/ui'
import { useTitle } from '../../hooks/useTitle'
import { ScreenTabs } from './common'
import { LINK_LABELS } from './linkKinds'

const KINDS = Object.keys(LINK_KINDS) as LinkKind[]

// Las pantallas que se pueden enlazar: las tuyas (2.x) y las compartidas contigo con «Enviar eventos»
function useCandidates(kind: LinkKind) {
	const own = useQuery({ queryKey: ['displays'], queryFn: api.listDisplays })
	const shared = useQuery({ queryKey: ['shared'], queryFn: api.listShared })
	const datos = LINK_KINDS[kind].datos
	return [
		...(own.data ?? []).filter((d) => d.protocol === 2).map((d) => ({ id: d.id, name: d.name, owner: '' })),
		...(shared.data?.displays ?? [])
			.filter((d) => !d.paused && d.permissions.includes('mensajes') && (!datos || d.permissions.includes('datos')))
			.map((d) => ({ id: d.id, name: d.name, owner: d.owner })),
	]
}

/** Pone la plantilla del enlace en las pantallas tuyas; las ajenas las decide su dueño. */
const putScenes = (link: Link) =>
	Promise.allSettled(link.displays.filter((d) => d.mine).map((d) => api.putLinkScene(d.id, link.kind)))

function NewLink({ onDone }: { onDone: () => void }) {
	const [kind, setKind] = useState<LinkKind>('mensaje')
	const [picked, setPicked] = useState<string[]>([])
	const candidates = useCandidates(kind)
	const create = useMutation({
		mutationFn: async (name: string) => {
			const link = await api.createLink({ name, kind, displays: picked })
			await putScenes(link)
			return link
		},
		onSuccess: () => {
			setPicked([])
			onDone()
		},
	})
	const onSubmit = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault()
		create.mutate(String(new FormData(e.currentTarget).get('name')).trim())
	}

	return (
		<form className="card space-y-4 p-4 sm:p-5" onSubmit={onSubmit} aria-labelledby="nuevo-enlace">
			<h2 id="nuevo-enlace">Nuevo enlace</h2>
			<label className="field max-w-sm">
				Nombre
				<input name="name" required maxLength={60} placeholder="Nosotros dos" />
			</label>
			<fieldset className="space-y-2">
				<legend className="mb-1 text-sm text-fg-muted">Qué se mandan</legend>
				<div className="grid gap-2 sm:grid-cols-2">
					{KINDS.map((k) => (
						<label key={k} className="flex items-start gap-2 rounded-md border border-line p-3 text-sm">
							<input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} />
							<span>
								<span className="font-medium">{LINK_LABELS[k].label}</span>
								<span className="block text-fg-muted">{LINK_LABELS[k].desc}</span>
							</span>
						</label>
					))}
				</div>
			</fieldset>
			<fieldset className="space-y-1">
				<legend className="mb-1 text-sm text-fg-muted">Pantallas (de 2 a {MAX_LINK_DISPLAYS})</legend>
				{candidates.length < 2 && (
					<p className="text-sm text-fg-muted">
						Hacen falta dos pantallas: las tuyas, o las que te comparten con permiso para enviar eventos.
					</p>
				)}
				{candidates.map((c) => (
					<label key={c.id} className="flex items-center gap-2 text-sm">
						<input
							type="checkbox"
							checked={picked.includes(c.id)}
							disabled={!picked.includes(c.id) && picked.length >= MAX_LINK_DISPLAYS}
							onChange={(e) => setPicked(e.target.checked ? [...picked, c.id] : picked.filter((x) => x !== c.id))}
						/>
						{c.name}
						{c.owner && <span className="text-fg-muted">· de {c.owner}</span>}
					</label>
				))}
			</fieldset>
			<p className="text-sm text-fg-muted">
				Tus pantallas pasan a mostrar la plantilla del enlace. En las de otra persona, la pone ella.
			</p>
			<Problems lines={api.errorLines(create.error)} />
			<button className="btn btn-primary" disabled={create.isPending || picked.length < 2}>
				Crear enlace
			</button>
		</form>
	)
}

export function LinkCard({ link }: { link: Link }) {
	const qc = useQueryClient()
	const refresh = () => qc.invalidateQueries({ queryKey: ['links'] })
	const act = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSuccess: refresh })
	const scenes = useMutation({ mutationFn: () => putScenes(link) })
	const { label } = LINK_LABELS[link.kind]

	return (
		<li className="card space-y-3 p-4">
			<div className="flex flex-wrap items-center gap-2">
				<h3 className="min-w-0 flex-1 font-medium">
					{link.name} <span className="badge ml-1">{label}</span>
					{link.paused && <span className="badge ml-1">En pausa</span>}
				</h3>
				{link.isOwner && (
					<span className="flex items-center gap-1.5 text-sm">
						<Switch
							checked={!link.paused}
							label={`Activo: ${link.name}`}
							busy={act.isPending}
							onChange={() => act.mutate(() => api.patchLink(link.id, { paused: !link.paused }))}
						/>
						Activo
					</span>
				)}
			</div>
			<p className="text-sm text-fg-muted">
				{link.displays.map((d) => (d.mine ? d.name : `${d.name} (de ${d.owner})`)).join(' · ')}
			</p>
			<div className="flex flex-wrap gap-2">
				<button type="button" className="btn btn-secondary" disabled={scenes.isPending} onClick={() => scenes.mutate()}>
					Poner la plantilla en mis pantallas
				</button>
				<button
					type="button"
					className="btn btn-ghost"
					disabled={act.isPending}
					onClick={() => act.mutate(() => api.deleteLink(link.id))}
				>
					{link.isOwner ? 'Borrar' : 'Sacar mis pantallas'}
				</button>
			</div>
			{scenes.isSuccess && <p className="text-sm text-fg-muted">Plantilla puesta.</p>}
			<Problems lines={api.errorLines(act.error)} />
		</li>
	)
}

export function Links() {
	useTitle('Enlaces')
	const qc = useQueryClient()
	const links = useQuery({ queryKey: ['links'], queryFn: api.listLinks })

	return (
		<>
			<div className="mb-5">
				<ScreenTabs />
			</div>
			<PageHeader
				title="Enlaces"
				description="Conecta tus pantallas, o las que te comparten, para que se manden mensajes, latidos o un chat."
			/>
			<div className="space-y-6">
				{links.isPending && <Loading />}
				<Problems lines={api.errorLines(links.error)} />
				{links.data && links.data.length === 0 && (
					<EmptyState icon="link" title="Aún no hay enlaces">
						Crea uno abajo: elige qué se mandan y qué pantallas van.
					</EmptyState>
				)}
				{!!links.data?.length && (
					<ul aria-label="Enlaces" className="space-y-3">
						{links.data.map((l) => (
							<LinkCard key={l.id} link={l} />
						))}
					</ul>
				)}
				<NewLink onDone={() => void qc.invalidateQueries({ queryKey: ['links'] })} />
				<p className="text-sm text-fg-muted">
					<To to="/salas" className="link">
						<Icon name="chevron" size={14} />
						Salas de chat (las de antes)
					</To>
				</p>
			</div>
		</>
	)
}
