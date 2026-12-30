import {
  abortPendingRecords,
  contentCacheKey,
  subscribe,
  type SharedRequest
} from './content-records'
import {
  contentKinds,
  parseSpaceNavigation,
  validateSummary,
  type ContentSummary
} from './content-validation'
import {
  openContentCache,
  optionalCacheOperation,
  PrivateAPIError,
  requestPrivate,
  SESSION_ENDED
} from './private-api'

export { contentReader, createTripDetailsReader } from './content-readers'
export {
  isTripHeader,
  type CatalogHeader,
  type ContentSummary,
  type SpaceNavigation,
  type SpacePageSummary,
  type SpaceSection,
  type TripHeader
} from './content-validation'

const summaryCacheKey = 'universe-content-summary'
const layoutPages = ['/', '/flashcards/'] as const
export type Page = (typeof layoutPages)[number]
const layoutKey = (page: Page) => 'universe-card-layout' + page

export const CONTENT_SUMMARY_CHANGED = 'universe:content-summary-changed'

let cachedSummaryDenied = false
let summaryCacheWrites = Promise.resolve()
let confirmedSummary: ContentSummary | undefined
let latestSummaryRead = 0
let confirmedRead = 0

type SummaryRequest = SharedRequest<ContentSummary | undefined> & {
  number: number
  finishedAt?: number
}
let summaryRequest: SummaryRequest | undefined

async function pruneObsoleteRecords(
  summary: ContentSummary,
  requestedAt: number
) {
  const cache = await openContentCache()
  if (!cache) return
  const keep = new Set(
    contentKinds.flatMap((kind) =>
      (summary[kind]?.items ?? []).map((card) => contentCacheKey(kind, card))
    )
  )
  keep.add(summaryCacheKey)
  for (const page of layoutPages) keep.add(layoutKey(page))
  await cache.prune(keep, requestedAt)
}

export async function readCachedLayout(page: Page) {
  const cache = await openContentCache()
  if (cachedSummaryDenied || !cache) return
  const [layout] = await cache.read([layoutKey(page)])
  return cachedSummaryDenied ? undefined : layout
}

export async function saveCachedLayout(page: Page, layout: unknown) {
  const cache = await openContentCache()
  if (!cachedSummaryDenied)
    await cache?.put(new Map([[layoutKey(page), layout]]))
}

function updateCachedSummary(summary?: ContentSummary) {
  const opened = openContentCache().catch(() => undefined)
  summaryCacheWrites = summaryCacheWrites
    .then(async () => {
      const cache = await opened
      if (!summary && cache)
        await Promise.all(
          [summaryCacheKey, ...layoutPages.map(layoutKey)].map((key) =>
            cache.remove(key)
          )
        )
      else if (confirmedSummary === summary && !cachedSummaryDenied)
        await cache?.put(new Map([[summaryCacheKey, summary]]))
    })
    .catch(() => {})
  return summaryCacheWrites
}

export function forgetCachedContentSummary() {
  if (!cachedSummaryDenied) {
    cachedSummaryDenied = true
    void updateCachedSummary()
  }
  return optionalCacheOperation(summaryCacheWrites)
}

export async function cachedContentSummary() {
  if (cachedSummaryDenied) return undefined
  if (confirmedSummary) return confirmedSummary
  const cache = await optionalCacheOperation(openContentCache())
  if (!cache) return undefined
  const [summary] =
    (await optionalCacheOperation(cache.read([summaryCacheKey]))) ?? []
  if (!summary || cachedSummaryDenied) return undefined
  try {
    return validateSummary(summary as ContentSummary)
  } catch {
    return undefined
  }
}

export async function requestContentSummary(
  signal: AbortSignal,
  previous?: ContentSummary
) {
  try {
    const requestedAt = performance.timeOrigin + performance.now()
    const since = previous?.version
    const path = '/api/v1/content-summary'
    const response = await requestPrivate(
      since ? `${path}?${new URLSearchParams({ since })}` : path,
      { signal }
    )
    const result = (await response.json()) as {
      kinds?: ContentSummary
      capabilities?: { phrasebook?: boolean }
      version?: string
      unchanged?: boolean
      navigation?: unknown
      hasFlashcards?: boolean
      hasPrivateCards?: boolean
    }
    if (result.unchanged && previous && since && result.version === since)
      return previous
    const summary = validateSummary(result.kinds)
    const navigation = parseSpaceNavigation(result.navigation)
    void pruneObsoleteRecords(summary, requestedAt).catch(() => {})
    return {
      ...summary,
      ...(result.capabilities?.phrasebook === true && {
        supportsPhrasebook: true
      }),
      ...(typeof result.version === 'string' &&
        result.version && {
          version: result.version
        }),
      ...(navigation && { navigation }),
      ...(result.hasFlashcards === true && { hasFlashcards: true }),
      ...(result.hasPrivateCards === true && { hasPrivateCards: true })
    }
  } catch (error) {
    // A web release can precede the deployment of the matching API.
    if (error instanceof PrivateAPIError && error.status === 404)
      return undefined
    throw error
  }
}

export function hasContentSummary() {
  return confirmedSummary !== undefined
}

export function lastConfirmedContentSummary() {
  return confirmedSummary
}

export function invalidateContentSummary(expected?: ContentSummary) {
  if (expected && expected !== confirmedSummary) return
  summaryRequest = undefined
}

export function clearSessionContent() {
  abortPendingRecords()
  const previous = confirmedSummary
  confirmedSummary = undefined
  confirmedRead = 0
  latestSummaryRead++
  summaryRequest?.controller.abort()
  invalidateContentSummary()
  if (previous && typeof document !== 'undefined')
    document.dispatchEvent(new CustomEvent(CONTENT_SUMMARY_CHANGED))
}

if (typeof document !== 'undefined')
  document.addEventListener(SESSION_ENDED, clearSessionContent)

if (typeof window !== 'undefined')
  window.addEventListener('offline', () => {
    if (confirmedSummary) {
      summaryRequest?.controller.abort()
      invalidateContentSummary()
    }
  })

function startSummaryRequest(): SummaryRequest {
  const controller = new AbortController()
  const request: SummaryRequest = {
    number: ++latestSummaryRead,
    controller,
    subscribers: 0,
    result: (async () => {
      const previous =
        confirmedSummary ??
        (await optionalCacheOperation(cachedContentSummary(), 100))
      controller.signal.throwIfAborted()
      return requestContentSummary(controller.signal, previous)
    })()
      .then((summary) => {
        request.finishedAt = Date.now()
        if (summaryRequest === request) {
          const previous = confirmedSummary
          confirmedSummary = summary
          confirmedRead = request.number
          if (summary && summary !== previous) {
            cachedSummaryDenied = false
            void updateCachedSummary(summary)
          }
          if (summary !== previous && typeof document !== 'undefined')
            document.dispatchEvent(
              new CustomEvent(CONTENT_SUMMARY_CHANGED, {
                detail: summary ?? null
              })
            )
        }
        return summary
      })
      .catch(async (error: unknown) => {
        if (summaryRequest === request) {
          if (
            error instanceof PrivateAPIError &&
            (error.status === 401 || error.status === 403)
          ) {
            const removal =
              error.status === 403 ? forgetCachedContentSummary() : undefined
            clearSessionContent()
            await removal
          } else invalidateContentSummary()
        }
        throw error
      })
  }
  return request
}

export async function currentContentSummary(
  signal: AbortSignal,
  maxAge?: number
): Promise<ContentSummary | undefined> {
  signal.throwIfAborted()
  if (!navigator.onLine && confirmedSummary) return confirmedSummary
  const finishedAt = summaryRequest?.finishedAt
  if (
    maxAge !== undefined &&
    finishedAt !== undefined &&
    Date.now() - finishedAt >= maxAge
  )
    invalidateContentSummary()
  if (!summaryRequest || summaryRequest.controller.signal.aborted)
    summaryRequest = startSummaryRequest()
  const subscribed = summaryRequest
  let summary: ContentSummary | undefined
  try {
    summary = await subscribe(subscribed, signal)
  } catch (error) {
    signal.throwIfAborted()
    if (
      error instanceof PrivateAPIError &&
      (error.status === 401 || error.status === 403)
    )
      throw error
    if (subscribed.number === latestSummaryRead) {
      if (
        !navigator.onLine &&
        confirmedSummary &&
        !(error instanceof PrivateAPIError)
      )
        return confirmedSummary
      throw error
    }
  }
  signal.throwIfAborted()
  if (subscribed.number === latestSummaryRead) return summary
  // A later read may already have succeeded and the retry after it may have failed.
  if (!summaryRequest && confirmedRead > subscribed.number)
    return confirmedSummary
  return currentContentSummary(signal)
}
