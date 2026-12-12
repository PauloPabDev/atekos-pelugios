import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
	plugins: [react(), tailwindcss()],
	// En dev la web va detrás de Caddy en :8080 (§10.4), así que el HMR tiene que salir por ese puerto
	server: { host: true, port: 5173, hmr: { clientPort: 8080 } },
	// 15 s: las páginas grandes pasan de 5 s cuando los tres paquetes prueban a la vez
	test: { environment: 'jsdom', setupFiles: ['./src/test/setup.ts'], testTimeout: 15_000 },
})
