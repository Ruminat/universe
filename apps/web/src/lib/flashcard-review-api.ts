import { PrivateAPIError, privateFetch } from './private-api'

export type Review = {
  id: number
  revision: number
  key: string
} & (
  | { rating: 'again' | 'remember'; reviewKey?: never }
  | { rating: 'undo'; reviewKey: string }
)

function payload({ revision, rating, reviewKey }: Review) {
  return { revision, rating, reviewKey }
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

async function postSingle(review: Review) {
  const response = await post(
    `${review.id}/review`,
    payload(review),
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
      return true
    throw new Error('Invalid review receipt')
  }
  // A proxy error alone cannot confirm that a card is gone or stale.
  if (receipt && typeof receipt === 'object' && 'error' in receipt) {
    if (response.status === 404 && receipt.error === 'Not Found') return false
    if (
      response.status === 409 &&
      receipt.error === 'revision conflict' &&
      'revision' in receipt &&
      isRevision(receipt.revision)
    )
      return false
  }
  throw apiError(response)
}

function saved(receipt: unknown, review: Review) {
  if (
    !receipt ||
    typeof receipt !== 'object' ||
    !('key' in receipt) ||
    receipt.key !== review.key ||
    !('status' in receipt)
  )
    throw new Error('Mismatched review receipt')
  if (receipt.status === 'missing') return false
  if ('revision' in receipt && isRevision(receipt.revision)) {
    if (receipt.status === 'conflict') return false
    if (receipt.status === 'saved' && receipt.revision === review.revision + 1)
      return true
  }
  throw new Error('Invalid review receipt')
}

export async function postReviews(reviews: Review[]) {
  const [first] = reviews
  if (!first) throw new Error('Empty review queue')
  if (reviews.length === 1) return postSingle(first)

  const response = await post('reviews', {
    reviews: reviews.map((item) => ({
      id: item.id,
      key: item.key,
      ...payload(item)
    }))
  })
  if (!response.ok) throw apiError(response)
  const receipts: unknown = await response.json()
  if (!Array.isArray(receipts) || receipts.length !== reviews.length)
    throw new Error('Incomplete review receipts')
  // Validate the whole response, including receipts after a conflict.
  return reviews.map((review, i) => saved(receipts[i], review)).every(Boolean)
}
