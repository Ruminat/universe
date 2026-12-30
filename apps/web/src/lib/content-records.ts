import {
  contentBody,
  validBody,
  type ContentCard,
  type ContentKind,
  type ContentPage,
  type ContentRecord
} from './content-validation'
import {
  openContentCache,
  optionalCacheOperation,
  PrivateAPIError,
  requestPrivate
} from './private-api'

export type ReadOptions = {
  onMiss?: (() => void) | undefined
  onHit?: () => void
  onForbidden?: () => void
  reloadBodies?: boolean
  cachedOnly?: boolean
  downloaded?: Map<string, unknown>
}

export type SharedRequest<T> = {
  controller: AbortController
  subscribers: number
  result: Promise<T>
}

type StoreBodies = (bodies: Map<string, unknown>) => Promise<void>

// Each document is pinned to one authenticated session. Requests for the same
// record version can serve both search and the foreground even if their batches differ.
type PendingBatch = SharedRequest<Map<string, unknown>>
const pendingRecords = new Map<string, PendingBatch>()

export function contentCacheKey(kind: ContentKind, card: ContentCard) {
  const params = new URLSearchParams({ id: card.id, version: card.version })
  return `${location.origin}/__universe/content-cache/${kind}?${params}`
}

export function changesDuringLoad(): never {
  throw new PrivateAPIError(409)
}

export function abortPendingRecords() {
  for (const batch of new Set(pendingRecords.values())) batch.controller.abort()
  pendingRecords.clear()
}

async function waitForContent<T>(request: Promise<T>, signal: AbortSignal) {
  const cancelled = Promise.withResolvers<never>()
  const abort = () => cancelled.reject(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  try {
    if (signal.aborted) abort()
    return await Promise.race([cancelled.promise, request])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

export async function subscribe<T>(
  batch: SharedRequest<T>,
  signal: AbortSignal,
  onForbidden?: () => void
) {
  batch.subscribers++
  try {
    return await waitForContent(batch.result, signal)
  } catch (error) {
    if (
      !signal.aborted &&
      error instanceof PrivateAPIError &&
      error.status === 403
    )
      onForbidden?.()
    throw error
  } finally {
    if (--batch.subscribers === 0 && signal.aborted) batch.controller.abort()
  }
}

export async function listRecords<T>(kind: ContentKind, signal: AbortSignal) {
  const params = new URLSearchParams({ limit: '50' })
  const records: ContentRecord<T>[] = []
  const cursors = new Set<string>()
  for (;;) {
    const response = await requestPrivate(`/api/v1/content/${kind}?${params}`, {
      signal
    })
    const page = (await response.json()) as ContentPage<T>
    if (!Array.isArray(page?.items)) throw new Error('Invalid content page')
    records.push(...page.items)
    if (!page.nextCursor) return records
    if (cursors.has(page.nextCursor)) throw new Error('Repeated content cursor')
    cursors.add(page.nextCursor)
    params.set('cursor', page.nextCursor)
  }
}

export async function getRecord<T>(
  kind: ContentKind,
  id: string,
  signal: AbortSignal
) {
  try {
    const response = await requestPrivate(
      `/api/v1/content/${kind}/${encodeURIComponent(id)}`,
      { signal }
    )
    const record = (await response.json()) as ContentRecord<T>
    if (!validBody(kind, record?.body))
      throw new Error('Invalid content record')
    return record
  } catch (error) {
    if (error instanceof PrivateAPIError && error.status === 404) return null
    throw error
  }
}

async function lookupRecords<T>(
  kind: ContentKind,
  cards: ContentCard[],
  signal: AbortSignal
) {
  const response = await requestPrivate(`/api/v1/content/${kind}/lookup`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: cards.map(({ id }) => id) })
  })
  const page = (await response.json()) as ContentPage<T>
  if (!Array.isArray(page?.items)) throw new Error('Invalid content batch')
  return page.items
}

async function downloadBodies(
  kind: ContentKind,
  cards: ContentCard[],
  single: boolean,
  signal: AbortSignal
) {
  const records = single
    ? [await getRecord<unknown>(kind, kind, signal)]
    : await lookupRecords<unknown>(kind, cards, signal)
  signal.throwIfAborted()
  const byID = new Map(records.map((record) => [record?.id, record]))
  const bodies = new Map<string, unknown>()
  for (const card of cards) {
    const record = byID.get(card.id)
    // A reader sharing only the unchanged members can still use this batch.
    // Each reader checks for its own missing versions after the download.
    if (!record || record.version !== card.version) continue
    if (!validBody(kind, record.body, card))
      throw new Error('Invalid content body')
    bodies.set(contentCacheKey(kind, card), record.body)
  }
  return bodies
}

function fetchMissingBodies(
  kind: ContentKind,
  cards: ContentCard[],
  single: boolean,
  signal: AbortSignal,
  store: StoreBodies,
  onForbidden?: () => void
) {
  signal.throwIfAborted()
  const batches = new Set<PendingBatch>()
  const missing = cards.filter((card) => {
    const existing = pendingRecords.get(contentCacheKey(kind, card))
    if (!existing || existing.controller.signal.aborted) return true
    batches.add(existing)
    return false
  })
  if (missing.length) {
    const controller = new AbortController()
    const keys = missing.map((card) => contentCacheKey(kind, card))
    const batch: PendingBatch = {
      controller,
      subscribers: 0,
      result: downloadBodies(kind, missing, single, controller.signal)
        .then((bodies) => {
          const stored = store(bodies)
          // A second reader can arrive after the response but before its IndexedDB transaction commits.
          void optionalCacheOperation(stored).then(forget)
          return bodies
        })
        .catch((error) => {
          forget()
          throw error
        })
    }
    function forget() {
      for (const key of keys)
        if (pendingRecords.get(key) === batch) pendingRecords.delete(key)
    }
    for (const key of keys) pendingRecords.set(key, batch)
    batches.add(batch)
  }
  return Promise.all(
    Array.from(batches, (batch) => subscribe(batch, signal, onForbidden))
  )
}

export async function readRecords<T>(
  kind: ContentKind,
  items: ContentCard[],
  single: boolean,
  signal: AbortSignal,
  options: ReadOptions
): Promise<T[]> {
  if (!items.length) return []
  const opening = openContentCache()
  const storage = await waitForContent(optionalCacheOperation(opening), signal)
  signal.throwIfAborted()
  const bodies = new Map<string, T>()
  if (options.reloadBodies) {
    for (const card of items) {
      const key = contentCacheKey(kind, card)
      if (options.downloaded?.has(key))
        bodies.set(card.id, options.downloaded.get(key) as T)
    }
  } else if (storage) {
    const reading = storage.read(
      items.map((card) => contentCacheKey(kind, card))
    )
    const hits = await waitForContent(
      navigator.onLine === false && !options.cachedOnly
        ? reading.catch(() => undefined)
        : optionalCacheOperation(reading),
      signal
    )
    hits?.forEach((body, index) => {
      const card = items[index]!
      if (validBody(kind, body, card)) bodies.set(card.id, body as T)
    })
    if (bodies.size) options.onHit?.()
  }
  signal.throwIfAborted()
  const missing = items.filter((card) => !bodies.has(card.id))
  if (missing.length) {
    if (options.cachedOnly || navigator.onLine === false)
      throw new TypeError('Content unavailable in the cache')
    options.onMiss?.()
  }
  const store: StoreBodies = async (downloaded) => {
    await storage?.put(downloaded)
  }

  for (let offset = 0; offset < missing.length; offset += 50) {
    const batch = missing.slice(offset, offset + 50)
    const results = await fetchMissingBodies(
      kind,
      batch,
      single,
      signal,
      store,
      options.onForbidden
    )
    signal.throwIfAborted()
    for (const card of batch) {
      const key = contentCacheKey(kind, card)
      const result = results.find((bodies) => bodies.has(key))
      if (!result) changesDuringLoad()
      const body = result.get(key) as T
      bodies.set(card.id, body)
      options.downloaded?.set(key, body)
    }
  }
  signal.throwIfAborted()
  return items.map((card) => contentBody(kind, card.id, bodies.get(card.id)!))
}
