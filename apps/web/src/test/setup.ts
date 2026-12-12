import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// El segundo por defecto de findBy* no basta con la máquina cargada
configure({ asyncUtilTimeout: 5000 })

// jsdom no implementa scrollIntoView (SectionTabs centra la pestaña activa)
Element.prototype.scrollIntoView = () => {}
// Ni <dialog> modal (el Lienzo del editor de plantillas): basta con abrirlo y avisar al cerrarlo
HTMLDialogElement.prototype.showModal = function () {
	this.open = true
}
HTMLDialogElement.prototype.close = function () {
	this.open = false
	this.dispatchEvent(new Event('close'))
}

// Sin `globals: true`, Testing Library no limpia sola entre tests; los borradores (useDraft) tampoco pasan de uno a otro
afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
	sessionStorage.clear()
})
