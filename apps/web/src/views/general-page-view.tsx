import {
  cachedContentSummary,
  contentReader,
  type ContentSummary
} from '../lib/content-cache'
import type { BillingContent } from '../lib/content-types'
import type { DocumentContent } from '../lib/document-tree'
import { PrivateAPIError } from '../lib/private-api'
import type { CardLayout } from './card-layout'
import type { SectionCard } from './card-renderer'
import { SkeletonCard } from './content-layout'
import type { generalCards } from './General'

export const generalSummaryTimeout = 6_000
export const generalCardsTimeout = 8_000
// The session check can take up to ten seconds before either read starts.
export const generalAttemptTimeout = 26_000

function accessFailure(error: unknown) {
  return error instanceof PrivateAPIError && [401, 403].includes(error.status)
}

export function transientFailure(error: unknown) {
  if (error instanceof PrivateAPIError)
    return [408, 429, 500, 502, 503, 504].includes(error.status)
  return (
    error instanceof TypeError ||
    (error instanceof DOMException && error.name === 'TimeoutError')
  )
}

async function readGeneralCard<T>(request: Promise<T>) {
  try {
    return { value: await request }
  } catch (error) {
    if (accessFailure(error)) throw error
    return { failure: { reason: error } }
  }
}

export async function loadGeneral(
  reader: ReturnType<typeof contentReader>,
  allowPartial: boolean,
  onCard?: (section: ReturnType<typeof generalCards>) => Promise<void>
) {
  const widgets = import('./General')
  async function report<T>(
    request: Promise<T>,
    preview: (
      value: T,
      loaded: Awaited<typeof widgets>
    ) => ReturnType<typeof generalCards>
  ) {
    const result = await readGeneralCard(request)
    if (result.value != null && onCard) {
      const section = preview(result.value, await widgets)
      if (section.hasCards) await onCard(section)
    }
    return result
  }
  const [billingResult, documentsResult] = await Promise.all([
    report(
      reader.section<BillingContent>('billing'),
      (billing, { generalCards }) => generalCards(billing, [])
    ),
    report(
      reader.list<DocumentContent>('document'),
      (documents, { generalCards }) => generalCards(null, documents)
    )
  ])
  const failures = [billingResult.failure, documentsResult.failure]
  const failure =
    failures.find(
      (item) =>
        item?.reason instanceof PrivateAPIError && item.reason.status === 409
    ) ??
    billingResult.failure ??
    documentsResult.failure
  const section = (await widgets).generalCards(
    billingResult.value ?? null,
    documentsResult.value ?? []
  )
  if (failure && (!allowPartial || !section.hasCards)) throw failure.reason
  return { ...section, failure }
}

export async function readCachedGeneralFallback(signal: AbortSignal) {
  const cached = await cachedContentSummary()
  signal.throwIfAborted()
  if (!cached) return undefined
  try {
    const section = await loadGeneral(
      contentReader(cached, signal, { cachedOnly: true }),
      true
    )
    signal.throwIfAborted()
    return section.hasCards ? section : undefined
  } catch {
    signal.throwIfAborted()
    return undefined
  }
}

export function withPendingGeneralCard(
  first: ReturnType<typeof generalCards>,
  summary: ContentSummary | undefined,
  measuredLayout: CardLayout | undefined
) {
  // Keep the other General card's slot while this body is already usable.
  const cards: SectionCard[] = [...first.cards]
  const pending = first.cards[0]?.id === 'billing' ? 'files' : 'billing'
  const expected =
    pending === 'billing'
      ? summary?.billing?.items.some(
          ({ id, cards: count }) => id === 'billing' && count > 0
        )
      : (summary?.document?.cardCount ?? 0) > 0
  if (expected) {
    const measured = measuredLayout?.cards.find(({ id }) => id === pending)
    const placeholder: SectionCard = {
      id: 'pending-' + pending,
      data: null,
      element: (
        <SkeletonCard
          id={pending}
          open={measured?.open ?? window.foldState?.get()[pending] ?? false}
          style={{ height: measured?.height }}
        />
      )
    }
    if (pending === 'billing') cards.unshift(placeholder)
    else cards.push(placeholder)
  }
  return cards
}
