import { expect, test, vi } from 'vitest'
import { cards, setupContentCacheTest } from './content-cache-test-fixture'
import {
  clearSessionContent,
  contentReader,
  currentContentSummary,
  invalidateContentSummary,
  requestContentSummary
} from './content-cache'
import type { ContentStore } from './content-store'
import { openContentCache, requestPrivate } from './private-api'

setupContentCacheTest()

test('A late old response preserves the newer cached body and the next summary prunes obsolete versions', async () => {
  const old = cards('doc', 1)
  const updated = {
    ...old,
    version: '2',
    items: old.items.map((item) => ({ ...item, version: '2' }))
  }
  const signal = new AbortController().signal
  const read = (entry: typeof old) =>
    contentReader({ document: entry }, signal).list<{ version: string }>(
      'document'
    )
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const body = (entry: typeof old) =>
    Response.json({
      items: entry.items.map((item) => ({
        ...item,
        body: { version: item.version }
      }))
    })
  vi.mocked(requestPrivate)
    .mockImplementationOnce(async () => {
      started.resolve()
      await release.promise
      return body(old)
    })
    .mockResolvedValueOnce(body(updated))
  const slow = read(old)
  await started.promise
  expect(await read(updated)).toEqual([{ version: '2' }])
  release.resolve()
  expect(await slow).toEqual([{ version: '1' }])
  expect(await read(updated)).toEqual([{ version: '2' }])
  expect(requestPrivate).toHaveBeenCalledTimes(2)
  vi.mocked(requestPrivate).mockResolvedValueOnce(
    Response.json({ kinds: { document: updated } })
  )
  await requestContentSummary(signal)
  const cache = await openContentCache()
  const keys = ['1', '2'].map(
    (v) =>
      'https://example.test/__universe/content-cache/document?id=doc0&version=' +
      v
  )
  await expect
    .poll(() => cache!.read(keys))
    .toEqual([undefined, { version: '2' }])
})

test('A summary is delivered even while local storage is stalled', async () => {
  const waiting = Promise.withResolvers<ContentStore | undefined>()
  vi.mocked(openContentCache).mockReturnValue(waiting.promise)
  vi.mocked(requestPrivate).mockResolvedValue(Response.json({ kinds: {} }))
  try {
    await expect(
      requestContentSummary(new AbortController().signal)
    ).resolves.toEqual({})
  } finally {
    waiting.resolve(undefined)
  }
})

test('A stale summary leaves versions written while its request was in flight', async () => {
  const signal = new AbortController().signal
  const start = Promise.withResolvers<Response>()
  const old = cards('doc', 1)
  const changed = cards('doc', 1)
  changed.items[0]!.version = '2'
  vi.mocked(requestPrivate)
    .mockReturnValueOnce(start.promise)
    .mockResolvedValueOnce(
      Response.json({
        items: [{ ...changed.items[0], body: { title: 'new' } }]
      })
    )
  const pending = requestContentSummary(signal)
  const cache = (await openContentCache())!
  const inventory = vi.spyOn(cache, 'prune')
  await contentReader({ document: changed }, signal).list('document')
  start.resolve(Response.json({ kinds: { document: old } }))
  await pending
  await vi.waitFor(() => expect(inventory).toHaveBeenCalled())
  expect(
    await contentReader({ document: changed }, signal).list('document')
  ).toEqual([{ title: 'new' }])
  expect(requestPrivate).toHaveBeenCalledTimes(2)
})

test('Reuses the previous snapshot only for a matching unchanged response', async () => {
  const signal = new AbortController().signal
  const previous = { version: 'v1:1:trip=1', trip: cards('trip', 1) }
  const reply = vi.mocked(requestPrivate)
  reply.mockResolvedValueOnce(
    Response.json({ version: previous.version, unchanged: true })
  )
  expect(await requestContentSummary(signal, previous)).toBe(previous)
  expect(reply).toHaveBeenCalledWith(
    '/api/v1/content-summary?since=v1%3A1%3Atrip%3D1',
    { signal }
  )
  expect(openContentCache).not.toHaveBeenCalled()
  reply.mockResolvedValueOnce(
    Response.json({ version: 'different', unchanged: true })
  )
  await expect(requestContentSummary(signal, previous)).rejects.toThrow(
    'Invalid content summary'
  )
})

test('Validates the stored summary on the first request after a reload', async () => {
  clearSessionContent()
  const previous = { version: 'v2:0:trip=1', trip: cards('trip', 1) }
  const cache = (await openContentCache())!
  await cache.put(new Map([['universe-content-summary', previous]]))
  vi.mocked(requestPrivate).mockResolvedValue(
    Response.json({ version: previous.version, unchanged: true })
  )
  try {
    expect(await currentContentSummary(new AbortController().signal)).toEqual(
      previous
    )
    expect(requestPrivate).toHaveBeenCalledWith(
      '/api/v1/content-summary?since=v2%3A0%3Atrip%3D1',
      { signal: expect.any(AbortSignal) }
    )
  } finally {
    clearSessionContent()
  }
})

test('an older in-flight summary cannot restore a deleted phrasebook language after reconciliation', async () => {
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('document', new EventTarget())
  clearSessionContent()
  const first = Promise.withResolvers<Response>()
  const signal = new AbortController().signal
  vi.mocked(requestPrivate).mockReturnValueOnce(first.promise)
  const before = currentContentSummary(signal)
  invalidateContentSummary()
  const kinds = { phrasebook: { ...cards('unused', 1), version: 'after' } }
  vi.mocked(requestPrivate).mockResolvedValueOnce(Response.json({ kinds }))
  const after = await currentContentSummary(signal)
  first.resolve(
    Response.json({
      kinds: { phrasebook: { ...kinds.phrasebook, version: 'before' } }
    })
  )
  await expect(before).resolves.toBe(after)
  clearSessionContent()
})

test('a failed third read cannot return an older in-flight summary after a successful second one', async () => {
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('document', new EventTarget())
  clearSessionContent()
  const signal = new AbortController().signal
  const first = Promise.withResolvers<Response>()
  vi.mocked(requestPrivate).mockReturnValueOnce(first.promise)
  const late = currentContentSummary(signal)
  invalidateContentSummary()
  vi.mocked(requestPrivate).mockResolvedValueOnce(
    Response.json({
      kinds: { phrasebook: { ...cards('book', 1), version: 'new' } }
    })
  )
  const confirmed = await currentContentSummary(signal)
  invalidateContentSummary()
  vi.mocked(requestPrivate).mockRejectedValueOnce(Error('unavailable'))
  await expect(currentContentSummary(signal)).rejects.toThrow('unavailable')
  first.resolve(
    Response.json({
      kinds: { phrasebook: { ...cards('book', 1), version: 'old' } }
    })
  )
  await expect(late).resolves.toBe(confirmed)
  expect(requestPrivate).toHaveBeenCalledTimes(3)
  clearSessionContent()
})
