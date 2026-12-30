import { expect, test, vi } from 'vitest'
import {
  batchIDs,
  cards,
  setupContentCacheTest
} from './content-cache-test-fixture'
import { contentReader } from './content-cache'
import { openContentCache, requestPrivate } from './private-api'

setupContentCacheTest()

test('Partial refresh resumes its missing batches without downloading valid bodies', async () => {
  const entry = cards('doc', 702)
  const summary = { document: entry }
  const requests: string[][] = []
  const signal = new AbortController().signal
  let failAt = -1
  vi.mocked(requestPrivate).mockImplementation((_url, init) => {
    const ids = batchIDs(init)
    requests.push(ids)
    if (requests.length === failAt) return Promise.reject(new Error('offline'))
    const items = entry.items
      .filter((item) => ids.includes(item.id))
      .map((item) => ({ ...item, body: { id: item.id } }))
    return Promise.resolve(Response.json({ items }))
  })
  const read = () =>
    contentReader(summary, signal).list<{ id: string }>('document')
  expect(await read()).toHaveLength(702)
  for (const item of entry.items.slice(1)) item.version = '2'
  requests.length = 0
  failAt = 3
  await expect(read()).rejects.toThrow('offline')
  expect(requests).toHaveLength(3)
  requests.length = 0
  failAt = -1
  expect(await read()).toEqual(entry.items.map(({ id }) => ({ id })))
  expect(requests.flat()).toEqual(entry.items.slice(101).map((item) => item.id))
  expect(requests.every((batch) => batch.length <= 50)).toBe(true)
})

test('Stalled cache writes cannot spend the page timeout on successive batches', async () => {
  const cache = (await openContentCache())!
  const stalled = Promise.withResolvers<void>()
  vi.spyOn(cache, 'put').mockReturnValue(stalled.promise)
  const document = cards('doc', 2001)
  vi.mocked(requestPrivate).mockImplementation((_url, init) =>
    Promise.resolve(
      Response.json({
        items: batchIDs(init).map((id) => ({ id, version: '1', body: { id } }))
      })
    )
  )
  try {
    const bodies = await contentReader(
      { document },
      AbortSignal.timeout(3000)
    ).list('document')
    expect(bodies).toHaveLength(2001)
    expect(requestPrivate).toHaveBeenCalledTimes(41)
  } finally {
    stalled.resolve()
  }
})

test('Overlapping readers share matching versions and can cancel independently', async () => {
  const first = cards('doc', 2)
  const second = {
    ...first,
    items: [first.items[1]!, { id: 'extra', version: '1', cards: 1 }]
  }
  const started = Promise.withResolvers<void>()
  const joined = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const requests: string[][] = []
  vi.mocked(requestPrivate).mockImplementation(async (_url, init) => {
    const ids = batchIDs(init)
    requests.push(ids)
    if (ids.includes('extra')) joined.resolve()
    else started.resolve()
    await release.promise
    init?.signal?.throwIfAborted()
    return Response.json({
      items: ids.map((id) => ({ id, version: '1', body: { id } }))
    })
  })
  const leaving = new AbortController()
  const foreground = contentReader({ document: first }, leaving.signal).list(
    'document'
  )
  await started.promise
  const search = contentReader(
    { document: second },
    new AbortController().signal
  ).list('document')
  await joined.promise
  leaving.abort()
  await expect(foreground).rejects.toMatchObject({ name: 'AbortError' })
  release.resolve()
  expect(await search).toEqual([{ id: 'doc1' }, { id: 'extra' }])
  expect(requests).toEqual([['doc0', 'doc1'], ['extra']])
})

test('A shared batch with a removed record still satisfies readers of its surviving record', async () => {
  const previous = cards('doc', 2)
  const current = {
    ...previous,
    count: 1,
    cardCount: 1,
    items: previous.items.slice(1)
  }
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<Response>()
  vi.mocked(requestPrivate).mockImplementationOnce(() => {
    started.resolve()
    return release.promise
  })
  const signal = new AbortController().signal
  const oldRead = contentReader({ document: previous }, signal).list('document')
  await started.promise
  const joined = Promise.withResolvers<void>()
  const newRead = contentReader({ document: current }, signal, {
    onMiss: joined.resolve
  }).list('document')
  await joined.promise
  release.resolve(
    Response.json({ items: [{ ...current.items[0], body: { title: 'Kept' } }] })
  )
  await expect(oldRead).rejects.toMatchObject({ status: 409 })
  expect(await newRead).toEqual([{ title: 'Kept' }])
  expect(requestPrivate).toHaveBeenCalledTimes(1)
})

test('A reader arriving during cache.put reuses the download and pending write', async () => {
  const cache = (await openContentCache())!
  const writing = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const put = vi.spyOn(cache, 'put').mockImplementation(async () => {
    writing.resolve()
    await release.promise
  })
  const summary = { document: cards('doc', 1) }
  vi.mocked(requestPrivate).mockImplementation(async () =>
    Response.json({
      items: [{ id: 'doc0', version: '1', body: { title: 'shared' } }]
    })
  )
  const read = (onMiss?: () => void) =>
    contentReader(summary, new AbortController().signal, { onMiss }).list(
      'document'
    )
  const first = read()
  await writing.promise
  const joined = Promise.withResolvers<void>()
  const second = read(joined.resolve)
  await joined.promise
  release.resolve()
  expect(await first).toEqual(await second)
  expect(requestPrivate).toHaveBeenCalledTimes(1)
  expect(put).toHaveBeenCalledTimes(1)
})

test('A stalled online IndexedDB read falls back to the API', async () => {
  const storage = (await openContentCache())!
  const pending = Promise.withResolvers<unknown[]>()
  const started = Promise.withResolvers<void>()
  vi.spyOn(storage, 'read').mockImplementation(() => {
    started.resolve()
    return pending.promise
  })
  vi.mocked(requestPrivate).mockResolvedValue(
    Response.json({
      items: [{ id: 'd0', version: '1', body: { title: 'network' } }]
    })
  )
  vi.useFakeTimers()
  try {
    const result = contentReader(
      { document: cards('d', 1) },
      new AbortController().signal
    ).list('document')
    await started.promise
    await vi.advanceTimersByTimeAsync(299)
    expect(requestPrivate).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(await result).toEqual([{ title: 'network' }])
    expect(requestPrivate).toHaveBeenCalledTimes(1)
  } finally {
    pending.resolve([])
    vi.useRealTimers()
  }
})
