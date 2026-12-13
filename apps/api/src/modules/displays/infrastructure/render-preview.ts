import { renderPreview, toRGBA, type AssetInput, type PreviewOptions, type TemplateV2 } from '@atekos/shared/v2'
import { PNG } from 'pngjs'

export type PreviewJob = Pick<PreviewOptions, 'vars' | 't' | 'rot' | 'now' | 'deviceId'> & {
	template: TemplateV2
	assets: Record<string, AssetInput>
	scale?: number | undefined
}

// Renderizador de referencia → PNG, ampliado por vecino más próximo.
export function renderPng({ template, scale = 1, ...options }: PreviewJob): Buffer {
	const frame = renderPreview(template, options)
	const rgba = toRGBA(frame.pixels)
	const png = new PNG({ width: frame.w * scale, height: frame.h * scale })
	for (let y = 0; y < png.height; y++)
		for (let x = 0; x < png.width; x++) {
			const from = (Math.floor(y / scale) * frame.w + Math.floor(x / scale)) * 4
			png.data.set(rgba.subarray(from, from + 4), (y * png.width + x) * 4)
		}
	return PNG.sync.write(png)
}
