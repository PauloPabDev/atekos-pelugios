import { Fragment, type ReactNode } from 'react'

// Markdown mínimo para las instrucciones de una plantilla: títulos, listas, código, negrita, cursiva y enlaces https.
// Todo son elementos de React (nada de HTML en crudo): lo que escriba quien sea no puede inyectar nada.
const INLINE = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g

function inline(text: string): ReactNode[] {
	return text.split(INLINE).map((part, i) => {
		if (part.startsWith('`') && part.length > 2) return <code key={i} className="mono">{part.slice(1, -1)}</code>
		if (part.startsWith('**') && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>
		if (part.startsWith('*') && part.length > 2) return <em key={i}>{part.slice(1, -1)}</em>
		const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part)
		if (link)
			return (
				<a key={i} href={link[2]} target="_blank" rel="noreferrer noopener" className="link">
					{link[1]}
				</a>
			)
		return <Fragment key={i}>{part}</Fragment>
	})
}

export function Markdown({ text }: { text: string }) {
	const out: ReactNode[] = []
	const lines = text.replace(/\r\n?/g, '\n').split('\n')
	for (let i = 0; i < lines.length; ) {
		const line = lines[i]!
		const key = out.length
		if (line.startsWith('```')) {
			const code: string[] = []
			for (i++; i < lines.length && !lines[i]!.startsWith('```'); i++) code.push(lines[i]!)
			i++
			out.push(
				<pre key={key} className="mono overflow-x-auto rounded-md border border-line bg-canvas p-3 text-xs">
					{code.join('\n')}
				</pre>,
			)
		} else if (/^#{1,3}\s/.test(line)) {
			const level = /^#+/.exec(line)![0].length
			const body = inline(line.replace(/^#+\s+/, ''))
			out.push(level === 1 ? <h3 key={key}>{body}</h3> : <h4 key={key} className="font-semibold">{body}</h4>)
			i++
		} else if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
			const ordered = /^\s*\d+\./.test(line)
			const items: string[] = []
			for (; i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i]!); i++)
				items.push(lines[i]!.replace(/^\s*([-*]|\d+\.)\s+/, ''))
			const li = items.map((t, n) => <li key={n}>{inline(t)}</li>)
			out.push(
				ordered ? (
					<ol key={key} className="list-decimal space-y-1 pl-5">
						{li}
					</ol>
				) : (
					<ul key={key} className="list-disc space-y-1 pl-5">
						{li}
					</ul>
				),
			)
		} else if (line.trim() === '') i++
		else {
			const para: string[] = []
			for (; i < lines.length && lines[i]!.trim() !== '' && !/^(```|#{1,3}\s|\s*([-*]|\d+\.)\s+)/.test(lines[i]!); i++)
				para.push(lines[i]!)
			out.push(<p key={key}>{inline(para.join(' '))}</p>)
		}
	}
	return <div className="space-y-3 text-sm break-words text-fg">{out}</div>
}
