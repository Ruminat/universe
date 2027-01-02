import { PrivateAPIError, privateFetch } from './private-api'

export type Review = {
  id: number
  revision: number
  key: string
} & (
  | {
      rating: 'again' | 'remember'
      reviewKey?: never
      mode?: 'practice'
      answeredAt?: string
      round?: string
      roundSize?: number
      activityUndo?: never
    }
  | {
      rating: 'undo'
      reviewKey: string
      mode?: 'practice'
      activityUndo?: true
      answeredAt?: never
      round?: never
      roundSize?: never
    }
)

export type ReviewResult = 'saved' | 'conflict' | 'missing' | 'undone-deleted'

export function isActivityReview(review: Review) {
  return (
    review.mode !== undefined ||
    review.answeredAt !== undefined ||
    review.round !== undefined ||
    review.roundSize !== undefined ||
    review.activityUndo === true
  )
}

export function reviewPayload({
  revision,
  rating,
  reviewKey,
  mode,
  answeredAt,
  round,
  roundSize,
  activityUndo
}: Review) {
  return {
    revision,
    rating,
    reviewKey,
    mode,
    answeredAt,
    round,
    roundSize,
    activityUndo
  }
}

function isRevision(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function post(path: string, body: unknown, key?: string) {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (key) headers.set('Idempotency-Key', key)
  return privateFetch('/api/v1/flashcards/' + path, {
    method: 'POST',
    keepalive: true,
    signal: AbortSignal.timeout(10_000),
    headers,
    body: JSON.stringify(body)
  })
}

function apiError(response: Response) {
  return new PrivateAPIError(
    response.status,
    response.headers.get('Retry-After')
  )
}

async function postSingle(review: Review): Promise<ReviewResult> {
  const response = await post(
    `${review.id}/review`,
    reviewPayload(review),
    review.key
  )
  const receipt: unknown = await response.json().catch(() => null)
  if (response.ok) {
    if (
      receipt &&
      typeof receipt === 'object' &&
      'revision' in receipt &&
      receipt.revision === review.revision + 1
    )
      return 'saved'
    throw new Error('Invalid review receipt')
  }
  // A proxy error alone cannot confirm that a card is gone or stale.
  if (receipt && typeof receipt === 'object' && 'error' in receipt) {
    if (response.status === 404 && receipt.error === 'Not Found')
      return 'missing'
    if (
      response.status === 409 &&
      receipt.error === 'revision conflict' &&
      'revision' in receipt &&
      isRevision(receipt.revision)
    )
      return 'conflict'
  }
  throw apiError(response)
}

function parseReceipt(receipt: unknown, review: Review): ReviewResult {
  if (
    !receipt ||
    typeof receipt !== 'object' ||
    !('key' in receipt) ||
    receipt.key !== review.key ||
    !('status' in receipt)
  )
    throw new Error('Mismatched review receipt')
  if (receipt.status === 'missing' && !('revision' in receipt)) return 'missing'
  if (
    receipt.status === 'undone-deleted' &&
    !('revision' in receipt) &&
    review.rating === 'undo' &&
    isActivityReview(review)
  )
    return 'undone-deleted'
  if ('revision' in receipt && isRevision(receipt.revision)) {
    if (receipt.status === 'conflict') return 'conflict'
    if (
      receipt.status === 'saved' &&
      (review.mode === 'practice' || receipt.revision === review.revision + 1)
    )
      return 'saved'
  }
  throw new Error('Invalid review receipt')
}

export async function postReviewResults(
  reviews: Review[],
  clockUncertainKeys: readonly string[] = []
): Promise<ReviewResult[]> {
  const [first] = reviews
  if (!first) throw new Error('Empty review queue')
  const includesActivity = reviews.some(isActivityReview)
  if (reviews.length === 1 && !includesActivity)
    return [await postSingle(first)]

  const response = await post('reviews', {
    sentAt: includesActivity ? new Date().toISOString() : undefined,
    clockUncertainKeys: clockUncertainKeys.length
      ? clockUncertainKeys
      : undefined,
    reviews: reviews.map((item) => ({
      id: item.id,
      key: item.key,
      ...reviewPayload(item)
    }))
  })
  if (!response.ok) throw apiError(response)
  const receipts: unknown = await response.json()
  if (!Array.isArray(receipts) || receipts.length !== reviews.length)
    throw new Error('Incomplete review receipts')
  // Validate the whole response, including receipts after a conflict.
  return reviews.map((review, i) => parseReceipt(receipts[i], review))
}
