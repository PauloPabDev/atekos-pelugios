// Núcleo de MetaDisplay 2 (MDP2). Se importa como `@atekos/shared/v2` (subruta en package.json); no se reexporta
// desde `@atekos/shared` para no mezclar nombres con v1.
// Contrato: MetaDisplay-C6/protocol-v2/CONTRATO.md · vectores de conformidad: ./__vectors__
export * from './expr'
export * from './canon'
export * from './schemas'
export * from './validate'
export * from './assets'
export * from './engine'
export * from './docs'
export * from './m24'
export type { Frame } from './compose'
export { type FontName, selectFont, textWidth, wrapText } from './fonts'
