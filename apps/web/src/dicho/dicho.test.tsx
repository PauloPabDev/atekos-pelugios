import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, test } from 'vitest'
import { Bandeja } from './Bandeja'
import { Palabra } from './Palabra'

function Demo({ initial = 7 }: { initial?: number }) {
	const [value, setValue] = useState(initial)
	const [open, setOpen] = useState(false)
	return (
		<>
			<p>
				Hoy van{' '}
				<Palabra
					text={String(value)}
					label="Pedidos"
					open={open}
					number={{ value, min: 0, max: 60, onChange: setValue }}
					onClick={() => setOpen(true)}
				/>
			</p>
			{open && (
				<Bandeja title="Pedidos" onClose={() => setOpen(false)}>
					<input aria-label="Pedidos" inputMode="numeric" value={value} onChange={(e) => setValue(+e.target.value)} />
				</Bandeja>
			)}
		</>
	)
}
const word = () => screen.getByRole('button', { name: /^Pedidos:/ })

test('la palabra dice su nombre y su valor, y las flechas la mueven sin pasarse', async () => {
	render(<Demo initial={59} />)
	expect(word()).toHaveAccessibleName('Pedidos: 59. Toca para cambiar')
	word().focus()
	await userEvent.keyboard('{ArrowUp}{ArrowRight}{ArrowUp}')
	expect(word()).toHaveTextContent('60')
	await userEvent.keyboard('{ArrowDown}{ArrowLeft}')
	expect(word()).toHaveTextContent('58')
})

test('arrastrar cambia el número y no abre la bandeja', () => {
	render(<Demo />)
	fireEvent.pointerDown(word(), { clientX: 100, button: 0 })
	fireEvent.pointerMove(word(), { clientX: 128 })
	fireEvent.click(word())
	expect(word()).toHaveTextContent('11')
	expect(screen.queryByRole('group')).not.toBeInTheDocument()
})

test('la bandeja se cierra con Listo, Escape o Enter y devuelve el foco a la palabra', async () => {
	render(<Demo />)
	for (const close of [
		() => userEvent.click(screen.getByRole('button', { name: 'Listo' })),
		() => userEvent.keyboard('{Escape}'),
		async () => {
			await userEvent.click(screen.getByRole('textbox', { name: 'Pedidos' }))
			await userEvent.keyboard('{Enter}')
		},
	]) {
		await userEvent.click(word())
		expect(word()).toHaveAttribute('aria-expanded', 'true')
		expect(screen.getByRole('group', { name: 'Pedidos' })).toBeInTheDocument()
		await close()
		expect(screen.queryByRole('group')).not.toBeInTheDocument()
		expect(word()).toHaveFocus()
	}
})
