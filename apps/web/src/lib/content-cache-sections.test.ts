import { expect, test, vi } from 'vitest'
import {
  batchIDs,
  cards,
  setupContentCacheTest
} from './content-cache-test-fixture'
import {
  contentReader,
  createTripDetailsReader,
  requestContentSummary
} from './content-cache'
import { openContentCache, requestPrivate } from './private-api'

setupContentCacheTest()

test('A false empty count or an invalid legacy group cannot become an empty catalog', async () => {
  const signal = new AbortController().signal
  const catalog = { ...cards('group', 1), cardCount: 0 }
  vi.mocked(requestPrivate).mockResolvedValueOnce(
    Response.json({ kinds: { catalog } })
  )
  await expect(requestContentSummary(signal)).rejects.toThrow(
    'Invalid content index'
  )
  catalog.items[0]!.cards = 0
  await expect(
    contentReader({ catalog: { ...catalog, invalid: true } }, signal).list(
      'catalog'
    )
  ).rejects.toThrow('Invalid content in section')
  expect(await contentReader({ catalog }, signal).list('catalog')).toEqual([])
  expect(requestPrivate).toHaveBeenCalledTimes(1)
})

test('Looks up only nonempty catalog groups and keeps their authoritative IDs', async () => {
  const catalog = cards('group', 3)
  catalog.cardCount = 1
  catalog.items[0]!.cards = 0
  catalog.items[2]!.cards = 0
  vi.mocked(requestPrivate).mockImplementation(async (_url, init) => {
    expect(batchIDs(init)).toEqual(['group1'])
    return Response.json({
      items: [
        {
          id: 'group1',
          version: '1',
          body: {
            id: 'legacy',
            title: 'Example',
            entries: [{ id: 'sample', title: 'Card' }]
          }
        }
      ]
    })
  })
  const result = await contentReader(
    { catalog },
    new AbortController().signal
  ).list('catalog')
  expect(result).toEqual([
    {
      id: 'group1',
      title: 'Example',
      entries: [{ id: 'sample', title: 'Card' }]
    }
  ])
  expect(requestPrivate).toHaveBeenCalledTimes(1)
})

test('Trip identity comes from the record for network, cache and paginated reads', async () => {
  const trip = cards('trip-', 2)
  const items = trip.items.map((item, index) => ({
    ...item,
    body: {
      from: '2042-01',
      ...(index === 0 ? { ID: 'legacy' } : { id: 'wrong' })
    }
  }))
  vi.mocked(requestPrivate).mockImplementation(async () =>
    Response.json({ items })
  )
  const signal = new AbortController().signal
  const expected = ['trip-0', 'trip-1']
  for (const summary of [{ trip }, { trip }, undefined]) {
    const bodies = await contentReader(summary, signal).list<{ id: string }>(
      'trip'
    )
    expect(bodies.map(({ id }) => id)).toEqual(expected)
  }
  expect(requestPrivate).toHaveBeenCalledTimes(2)
})

test('Opening many trips batches only their rows and preserves the order of legacy events', async () => {
  const trip = cards('trip-', 120)
  const event = {
    ...cards('event-', 120),
    items: cards('event-', 120).items.map((card, i) => ({
      ...card,
      tripId: trip.items[i]!.id
    }))
  }
  const read = createTripDetailsReader({ trip, event })
  const signal = new AbortController().signal
  const requests: string[][] = []
  vi.mocked(requestPrivate).mockImplementation(async (url, init) => {
    const ids = batchIDs(init)
    requests.push(ids)
    return Response.json({
      items: ids.map((id) => ({
        id,
        version: '1',
        body: url.includes('/trip/')
          ? { from: '2042-01' }
          : {
              tripId: id.replace('event-', 'trip-'),
              item: { kind: 'event', name: id }
            }
      }))
    })
  })
  await Promise.all(trip.items.slice(0, 100).map(({ id }) => read(id, signal)))
  expect(requests.map((ids) => ids.length)).toEqual([50, 50, 50, 50])
  expect(requests.flat()).not.toContain('trip-100')
  expect((await read('trip-31', signal)).items).toEqual([
    { kind: 'event', name: 'event-31' }
  ])
  expect(requests).toHaveLength(4)
})

test('Lazy trips refetch only the malformed cached event, including damaged flight documents', async () => {
  const trip = cards('trip-', 1)
  const event = {
    ...cards('event-', 3),
    items: cards('event-', 3).items.map((card) => ({
      ...card,
      tripId: 'trip-0'
    }))
  }
  const storage = (await openContentCache())!
  const keys = event.items.map(
    ({ id }) =>
      `https://example.test/__universe/content-cache/event?id=${id}&version=1`
  )
  const eventBody = (item: unknown) => ({ tripId: 'trip-0', item })
  const item = { kind: 'event', name: 'Fixture' }
  await storage.put(
    new Map<string, unknown>([
      [
        'https://example.test/__universe/content-cache/trip?id=trip-0&version=1',
        { from: '2042-01' }
      ],
      [keys[0]!, eventBody(item)],
      [keys[1]!, eventBody(null)],
      [keys[2]!, eventBody({ kind: 'flight', documents: [null] })]
    ])
  )
  vi.mocked(requestPrivate).mockImplementation(async (_url, init) => {
    const ids = batchIDs(init)
    expect(ids).toEqual(['event-1', 'event-2'])
    return Response.json({
      items: ids.map((id) => ({ id, version: '1', body: eventBody(item) }))
    })
  })
  const read = createTripDetailsReader({ trip, event })
  const signal = new AbortController().signal
  expect((await read('trip-0', signal)).items).toEqual([item, item, item])
  expect((await read('trip-0', signal)).items).toEqual([item, item, item])
  expect(requestPrivate).toHaveBeenCalledTimes(1)
})

test('A damaged cached phrasebook is refetched and a malformed response stays out of IndexedDB', async () => {
  const storage = (await openContentCache())!
  vi.spyOn(storage, 'read').mockResolvedValue([{ languages: [{ id: 'tr' }] }])
  const summary = {
    phrasebook: {
      ...cards('unused', 1),
      items: [{ id: 'phrasebook', version: 'v', cards: 1 }]
    }
  }
  const read = () =>
    contentReader(summary, new AbortController().signal).section('phrasebook')
  const reply = (body: unknown) =>
    Response.json({ id: 'phrasebook', version: 'v', body })
  vi.mocked(requestPrivate).mockResolvedValueOnce(reply({}))
  await expect(read()).rejects.toThrow('Invalid content record')
  const body = {
    baseLanguageTag: 'ru',
    languages: [],
    categories: [],
    phrases: []
  }
  vi.mocked(requestPrivate).mockResolvedValueOnce(reply(body))
  await expect(read()).resolves.toEqual(body)
  expect(requestPrivate).toHaveBeenCalledTimes(2)
})
