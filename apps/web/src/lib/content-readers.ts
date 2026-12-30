import {
  changesDuringLoad,
  getRecord,
  listRecords,
  readRecords,
  subscribe,
  type ReadOptions,
  type SharedRequest
} from './content-records'
import {
  contentBody,
  validBody,
  type ContentKind,
  type ContentSummary
} from './content-validation'
import type { Trip, TripItem } from './travel'

// Fold changes from one interaction share lookups, including «Развернуть всё».
export function createTripDetailsReader(
  summary: ContentSummary,
  options: ReadOptions = {}
) {
  type TripBatch = SharedRequest<Map<string, Trip>> & { ids: Set<string> }
  let pending: TripBatch | undefined
  async function readTrips(ids: Set<string>, signal: AbortSignal) {
    const [trips, events] = await Promise.all([
      readRecords<Omit<Trip, 'items'>>(
        'trip',
        (summary.trip?.items ?? []).filter(({ id }) => ids.has(id)),
        false,
        signal,
        options
      ),
      readRecords<{ tripId: string; item: TripItem }>(
        'event',
        (summary.event?.items ?? []).filter(
          ({ tripId }) => tripId && ids.has(tripId)
        ),
        false,
        signal,
        options
      )
    ])
    const byId = new Map(
      trips.map((trip) => [trip.id, { ...trip, items: [] as TripItem[] }])
    )
    for (const { tripId, item } of events) byId.get(tripId)?.items.push(item)
    return byId
  }
  return async (id: string, signal: AbortSignal) => {
    signal.throwIfAborted()
    if (!pending || pending.controller.signal.aborted) {
      const ids = new Set<string>()
      const controller = new AbortController()
      pending = {
        ids,
        controller,
        subscribers: 0,
        result: Promise.resolve().then(() => {
          if (pending?.ids === ids) pending = undefined
          controller.signal.throwIfAborted()
          return readTrips(ids, controller.signal)
        })
      }
    }
    pending.ids.add(id)
    const trips = await subscribe(pending, signal)
    return trips.get(id) ?? changesDuringLoad()
  }
}

export function contentReader(
  summary: ContentSummary | undefined,
  signal: AbortSignal,
  options: ReadOptions = {}
) {
  return {
    hasTrips: !summary || Boolean(summary.trip?.count),
    async list<T>(kind: ContentKind) {
      if (!summary)
        return (await listRecords<T>(kind, signal)).map(({ id, body }) => {
          if (!validBody(kind, body)) throw new Error('Invalid content record')
          return contentBody(kind, id, body)
        })
      if (summary[kind]?.invalid) throw new Error('Invalid content in section')
      const items = (summary[kind]?.items ?? []).filter(
        (card) => kind !== 'catalog' || card.cards > 0
      )
      return readRecords<T>(kind, items, false, signal, options)
    },
    async section<T>(kind: ContentKind) {
      if (!summary)
        return (await getRecord<T>(kind, kind, signal))?.body ?? null
      const items = summary[kind]?.items.filter(({ id }) => id === kind) ?? []
      const [body] = await readRecords<T>(kind, items, true, signal, options)
      return body ?? null
    }
  }
}
