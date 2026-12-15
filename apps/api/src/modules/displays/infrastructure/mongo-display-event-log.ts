import type { Db } from 'mongodb'
import type { DisplayEventLog, NewCommandEvent, NewDeviceAlert, NewDeviceEvent, NewTouchEvent } from '../domain/ports'

// Los documentos de DISENO §2 y los eventos MDP2. `displayId` es el uuid como string (metaField).
type Doc = { ts: Date } & (
	(NewTouchEvent & { kind: 'touch' }) |
	(NewCommandEvent & { kind: 'command' }) |
	(NewDeviceEvent & { kind: 'event' }) |
	(NewDeviceAlert & { kind: 'alert' })
)
type TouchDoc = Extract<Doc, { kind: 'touch' }>
type EventDoc = Extract<Doc, { kind: 'event' }>
type AlertDoc = Extract<Doc, { kind: 'alert' }>

export const makeMongoDisplayEventLog = (db: Db): DisplayEventLog => {
	const events = db.collection<Doc>('display_events')
	return {
		async appendTouch(e) {
			await events.insertOne({ ts: new Date(), kind: 'touch', ...e })
		},
		async listTouches(displayId, limit) {
			const docs = await events
				.find<TouchDoc>({ displayId, kind: 'touch' })
				.sort({ ts: -1, _id: -1 }) // _id desempata dos toques del mismo ms
				.limit(limit)
				.toArray()
			return docs.map((d) => ({
				ts: d.ts.toISOString(),
				eventId: d.eventId,
				actionId: d.actionId,
				name: d.name,
				x: d.x,
				y: d.y,
				templateId: d.templateId,
				templateVersion: d.templateVersion,
				status: d.status,
				toast: d.toast,
				source: d.source ?? null, // los documentos anteriores a la 1.1 no los tienen
				button: d.button ?? null,
				press: d.press ?? null,
			}))
		},
		async appendCommand(e) {
			await events.insertOne({ ts: new Date(), kind: 'command', ...e })
		},
		async appendDeviceEvent(e) {
			await events.insertOne({ ts: new Date(), kind: 'event', ...e })
		},
		async appendDeviceAlert(e) {
			await events.insertOne({ ts: new Date(), kind: 'alert', ...e })
		},
		async listDeviceAlerts(displayId, limit) {
			const docs = await events
				.find<AlertDoc>({ displayId, kind: 'alert' })
				.sort({ ts: -1, _id: -1 })
				.limit(limit)
				.toArray()
			return docs.map((d) => ({
				ts: d.ts.toISOString(),
				code: d.code,
				level: d.level,
				msg: d.msg,
				data: d.data,
				id: d.id,
				boot: d.boot,
			}))
		},
		async listDeviceEvents(displayId, limit) {
			const docs = await events
				.find<EventDoc>({ displayId, kind: 'event' })
				.sort({ ts: -1, _id: -1 })
				.limit(limit)
				.toArray()
			return docs.map((d) => ({ ts: d.ts.toISOString(), name: d.name, data: d.data, id: d.id, boot: d.boot }))
		},
	}
}
