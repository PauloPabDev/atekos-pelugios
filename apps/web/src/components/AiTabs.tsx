import { SectionTabs } from './SectionTabs'

export const AiTabs = () => (
	<SectionTabs
		label="Conectar IA"
		tabs={[
			{ to: '/conectar', label: 'Conectar una IA', end: true },
			{ to: '/tokens', label: 'Claves de acceso' },
		]}
	/>
)
