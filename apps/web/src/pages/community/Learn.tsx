// Aprende: las 7 guías que ya sirve el MCP, abiertas a todos (también sin cuenta)
import { Fragment, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import * as api from '../../api'
import { Problems } from '../../components/Problems'
import { Loading, PageHeader } from '../../components/ui'
import { useTitle } from '../../hooks/useTitle'
import { CommunityTabs } from './common'

const useSkills = () => useQuery({ queryKey: ['skills'], queryFn: api.listSkills, staleTime: Infinity })

export function Learn() {
	useTitle('Aprende')
	const skills = useSkills()
	return (
		<div className="space-y-4">
			<CommunityTabs />
			<PageHeader
				title="Aprende"
				description="Siete guías para crear escenas, en orden. Son las mismas que usa una IA conectada por MCP."
			/>
			<Problems lines={api.errorLines(skills.error)} />
			{skills.isPending && <Loading />}
			<ol className="card divide-y divide-line">
				{skills.data?.map((s, i) => (
					<li key={s.name}>
						<Link to={`/aprende/${s.name}`} className="flex gap-3 p-4 hover:bg-subtle">
							<span className="font-mono text-sm text-fg-subtle">{i + 1}</span>
							<span className="min-w-0">
								<span className="block font-medium text-fg">{s.title}</span>
								<span className="block text-sm text-fg-muted">{s.description}</span>
							</span>
						</Link>
					</li>
				))}
			</ol>
			<p className="text-sm text-fg-muted">
				¿Ya sabes lo que quieres hacer?{' '}
				<Link className="link" to="/galeria">
					Busca en la galería
				</Link>{' '}
				una escena parecida y remézclala.
			</p>
		</div>
	)
}

export function GuidePage() {
	const { name = '' } = useParams()
	const skills = useSkills()
	const text = useQuery({ queryKey: ['skill', name], queryFn: () => api.getSkillText(name), retry: false })
	const i = skills.data?.findIndex((s) => s.name === name) ?? -1
	const skill = skills.data?.[i]
	const next = skills.data?.[i + 1]
	useTitle(skill?.title ?? 'Aprende')
	return (
		<div className="space-y-4">
			<CommunityTabs />
			<p className="text-sm">
				<Link className="link" to="/aprende">
					← Todas las guías
				</Link>
			</p>
			<Problems lines={api.errorLines(text.error, { not_found: 'Esta guía no existe.' })} />
			{text.isPending && <Loading />}
			{text.data && (
				<article className="card space-y-3 p-4 sm:p-6">
					<Markdown text={text.data} />
				</article>
			)}
			<div className="flex flex-wrap justify-between gap-2 text-sm">
				<a className="link" href={`/api/v1/skills/${encodeURIComponent(name)}`} download={`${name}.md`}>
					Descargar la guía (.md)
				</a>
				{next && (
					<Link className="link" to={`/aprende/${next.name}`}>
						Siguiente: {next.title} →
					</Link>
				)}
			</div>
		</div>
	)
}

// Markdown mínimo de las guías: títulos, listas, bloques de código, tablas y **negrita** / `código`.
// Sin HTML: todo se pinta como texto de React, así que nada de la guía puede inyectar marcado.
export function Markdown({ text }: { text: string }) {
	const lines = text.replace(/\r\n?/g, '\n').split('\n')
	const out: ReactNode[] = []
	let i = 0
	const key = () => out.length
	while (i < lines.length) {
		const line = lines[i]!
		if (line.startsWith('```')) {
			const code: string[] = []
			for (i++; i < lines.length && !lines[i]!.startsWith('```'); i++) code.push(lines[i]!)
			i++
			out.push(
				<pre key={key()} className="overflow-x-auto rounded-md bg-subtle p-3 font-mono text-xs leading-relaxed">
					{code.join('\n')}
				</pre>,
			)
			continue
		}
		const heading = /^(#{1,4})\s+(.*)$/.exec(line)
		if (heading) {
			const level = heading[1]!.length
			const H = (['h1', 'h2', 'h3', 'h4'] as const)[level - 1]!
			out.push(
				<H key={key()} className={level === 1 ? '' : 'pt-2'}>
					{inline(heading[2]!)}
				</H>,
			)
			i++
			continue
		}
		if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
			const ordered = /^\s*\d+\./.test(line)
			const items: string[] = []
			for (; i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i]!); i++)
				items.push(lines[i]!.replace(/^\s*([-*]|\d+\.)\s+/, ''))
			const L = ordered ? 'ol' : 'ul'
			out.push(
				<L key={key()} className={`space-y-1 pl-5 ${ordered ? 'list-decimal' : 'list-disc'}`}>
					{items.map((t, n) => (
						<li key={n}>{inline(t)}</li>
					))}
				</L>,
			)
			continue
		}
		if (line.startsWith('|')) {
			const rows: string[][] = []
			for (; i < lines.length && lines[i]!.startsWith('|'); i++) {
				const cells = lines[i]!.replace(/^\||\|$/g, '')
					.split('|')
					.map((c) => c.trim())
				if (!cells.every((c) => /^:?-+:?$/.test(c))) rows.push(cells)
			}
			const [head, ...body] = rows
			out.push(
				<div key={key()} className="overflow-x-auto">
					<table className="w-full text-sm">
						<thead>
							<tr>
								{head?.map((c, n) => (
									<th key={n} className="border-b border-line p-2 text-left">
										{inline(c)}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{body.map((r, n) => (
								<tr key={n}>
									{r.map((c, m) => (
										<td key={m} className="border-b border-line p-2 align-top">
											{inline(c)}
										</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
				</div>,
			)
			continue
		}
		if (!line.trim()) {
			i++
			continue
		}
		const para: string[] = []
		for (; i < lines.length && lines[i]!.trim() && !/^(```|#|\||\s*([-*]|\d+\.)\s)/.test(lines[i]!); i++)
			para.push(lines[i]!)
		out.push(
			<p key={key()} className="leading-relaxed">
				{inline(para.join(' '))}
			</p>,
		)
	}
	return <>{out}</>
}

function inline(text: string): ReactNode {
	return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, n) => {
		if (part.startsWith('`') && part.endsWith('`') && part.length > 1)
			return (
				<code key={n} className="rounded bg-subtle px-1 font-mono text-[0.9em]">
					{part.slice(1, -1)}
				</code>
			)
		if (part.startsWith('**') && part.endsWith('**') && part.length > 3) return <b key={n}>{part.slice(2, -2)}</b>
		return <Fragment key={n}>{part}</Fragment>
	})
}
