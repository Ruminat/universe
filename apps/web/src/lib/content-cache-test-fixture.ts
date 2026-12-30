import { afterEach, beforeEach, vi } from 'vitest'
import type { ContentStore } from './content-store'
import { openContentCache, type requestPrivate } from './private-api'

vi.mock(import('./private-api'), async (importOriginal) => ({
  ...(await importOriginal()),
  openContentCache: vi.fn<typeof openContentCache>(),
  requestPrivate: vi.fn<typeof requestPrivate>()
}))

export function setupContentCacheTest() {
  beforeEach(() => {
    vi.stubGlobal('location', new URL('https://example.test'))
    vi.stubGlobal('window', globalThis)
    vi.mocked(openContentCache).mockResolvedValue(createMemoryContentStore())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetAllMocks()
  })
}

export function batchIDs(init?: RequestInit) {
  if (typeof init?.body !== 'string')
    throw new Error('Expected JSON lookup body')
  return (JSON.parse(init.body) as { ids: string[] }).ids
}

export function cards(prefix: string, count: number) {
  const items = Array.from({ length: count }, (_, i) => ({
    id: prefix + i,
    version: '1',
    cards: 1
  }))
  return { count, cardCount: count, items, version: '1', lastUpdated: 0 }
}

function createMemoryContentStore(): ContentStore {
  const records = new Map<string, { body: unknown; at: number }>()
  return {
    read: async (keys) => keys.map((key) => records.get(key)?.body),
    put: async (bodies) => {
      for (const [key, body] of bodies)
        records.set(key, {
          body,
          at: performance.timeOrigin + performance.now()
        })
    },
    remove: async (key) => {
      records.delete(key)
    },
    updateVault: vi.fn<ContentStore['updateVault']>(),
    prune: async (keep, before) => {
      for (const [key, row] of records)
        if (!keep.has(key) && row.at < before) records.delete(key)
    },
    close() {}
  }
}
