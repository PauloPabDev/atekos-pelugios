import type { RedisClientType as Redis } from 'redis'
import type { StreamEvent } from '@atekos/shared/v2'
import type { UiPublisher } from '../displays/domain/ports'

const PREFIX = 'md:ui:'

// Un canal Redis por dueño (`md:ui:<ownerId>`): cada instancia recibe todos y reparte a sus clientes SSE.
export const makeUiBus = (redis: Redis, sub: Redis) => ({
	publish: (ownerId, event) => redis.publish(PREFIX + ownerId, JSON.stringify(event)).then(() => {}),
	subscribe: (fn: (ownerId: string, event: StreamEvent) => void) =>
		sub.pSubscribe(`${PREFIX}*`, (raw, channel) => fn(channel.slice(PREFIX.length), JSON.parse(raw) as StreamEvent)),
} satisfies UiPublisher & { subscribe: unknown })
export type UiBus = ReturnType<typeof makeUiBus>
