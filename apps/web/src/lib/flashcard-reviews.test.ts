import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { privateFetch } from './private-api'
import { reviewScope } from './flashcard-storage'
import { flashcardReviews, reviewLimit } from './flashcard-reviews'

vi.mock(import('./private-api'), async (original) => ({
  ...(await original()),
  privateFetch: vi.fn<typeof privateFetch>()
}))

vi.mock(import('./flashcard-storage'), () => ({
  reviewScope: vi.fn<typeof reviewScope>()
}))

function createStorage() {
  const data = new Map<string, string>()
  return new Proxy(
    {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, String(value))
      },
      removeItem: (key: string) => {
        data.delete(key)
      },
      clear: () => {
        data.clear()
      },
      get length() {
        return data.size
      },
      key: (index: number) => Array.from(data.keys())[index] ?? null
    },
    {
      ownKeys: () => Array.from(data.keys()),
      getOwnPropertyDescriptor: (_, prop) =>
        typeof prop === 'string' && data.has(prop)
          ? { enumerable: true, configurable: true, value: data.get(prop) }
          : undefined
    }
  )
}

function uuid(index: number) {
  return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
}

let online = true
let scopeCounter = 0

beforeEach(() => {
  online = true
  const storage = createStorage()
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', {
    get setTimeout() {
      return globalThis.setTimeout
    },
    get clearTimeout() {
      return globalThis.clearTimeout
    },
    addEventListener: () => {}
  })
  vi.stubGlobal('document', {
    addEventListener: () => {}
  })
  vi.stubGlobal('navigator', {
    get onLine() {
      return online
    },
    locks: {
      request: async (
        _name: string,
        optionsOrCallback: unknown,
        maybeCallback?: (lock: object) => unknown
      ) => {
        const callback =
          typeof optionsOrCallback === 'function'
            ? (optionsOrCallback as (lock: object) => unknown)
            : maybeCallback!
        return await callback({})
      }
    }
  })
  vi.mocked(reviewScope).mockReturnValue(`scope-${++scopeCounter}`)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('flashcardReviews outbox', () => {
  it('retains offline ratings and allows cancelling an unsent rating', async () => {
    online = false
    const queue = flashcardReviews()
    const key = uuid(1)

    expect(
      queue.enqueue({ id: 10, revision: 0, rating: 'remember', key })
    ).toBe(true)
    expect(queue.snapshot()).toEqual({
      pending: 1,
      issue: 'offline',
      conflicts: 0
    })

    await expect(queue.cancelUnsent(key)).resolves.toBe(true)
    expect(queue.snapshot()).toEqual({
      pending: 0,
      issue: '',
      conflicts: 0
    })
    expect(privateFetch).not.toHaveBeenCalled()
  })

  it('retains a rating on an unverified proxy 403 and clears it on a verified 409 conflict', async () => {
    vi.useFakeTimers()
    vi.mocked(privateFetch).mockResolvedValueOnce(
      new Response('Forbidden by proxy', { status: 403 })
    )
    const queue = flashcardReviews()
    const key = uuid(2)
    queue.enqueue({ id: 11, revision: 1, rating: 'again', key })

    await vi.waitFor(() => {
      expect(queue.snapshot()).toEqual({
        pending: 1,
        issue: 'blocked',
        conflicts: 0
      })
    })
    await expect(queue.cancelUnsent(key)).resolves.toBe(false)

    vi.mocked(privateFetch).mockResolvedValueOnce(
      Response.json(
        { error: 'revision conflict', revision: 2 },
        { status: 409 }
      )
    )
    await vi.advanceTimersByTimeAsync(2_000)
    queue.retry()

    await vi.waitFor(() => {
      expect(queue.snapshot()).toEqual({
        pending: 0,
        issue: '',
        conflicts: 1
      })
    })
  })

  it('caps regular reviews at reviewLimit while reserving one slot for undo', () => {
    online = false
    const queue = flashcardReviews()
    for (let i = 1; i <= reviewLimit; i++) {
      expect(
        queue.enqueue({ id: i, revision: 0, rating: 'remember', key: uuid(i) })
      ).toBe(true)
    }
    expect(
      queue.enqueue({
        id: 99,
        revision: 0,
        rating: 'remember',
        key: uuid(99)
      })
    ).toBe(false)
    expect(
      queue.enqueue({
        id: 1,
        revision: 1,
        rating: 'undo',
        key: uuid(100),
        reviewKey: uuid(1)
      })
    ).toBe(true)
  })
})

function reconnect() {
  const queue = flashcardReviews()
  const reviews = [
    { id: 5, key: uuid(1), revision: 0, rating: 'again' },
    { id: 5, key: uuid(2), revision: 1, rating: 'undo', reviewKey: uuid(1) },
    { id: 6, key: uuid(3), revision: 4, rating: 'remember' }
  ] as const
  online = false
  for (const review of reviews) expect(queue.enqueue(review)).toBe(true)
  online = true
  queue.retry()
  return { queue, reviews }
}

describe('flashcard review batches', () => {
  it('sends the entire offline queue in order without local metadata', async () => {
    vi.mocked(privateFetch).mockResolvedValueOnce(
      Response.json([
        { key: uuid(1), status: 'saved', revision: 1 },
        { key: uuid(2), status: 'saved', revision: 2 },
        { key: uuid(3), status: 'conflict', revision: 5 }
      ])
    )
    const { queue, reviews } = reconnect()
    await vi.waitFor(() => expect(queue.snapshot().pending).toBe(0))
    expect(queue.snapshot().conflicts).toBe(1)
    expect(privateFetch).toHaveBeenCalledExactlyOnceWith(
      '/api/v1/flashcards/reviews',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ reviews })
      })
    )
  })

  it('retains an unverified batch even after a missing card, then retries with the same keys', async () => {
    vi.useFakeTimers()
    const first = { key: uuid(1), status: 'missing' }
    const second = { key: uuid(2), status: 'missing' }
    const last = { key: uuid(3), status: 'saved', revision: 5 }
    vi.mocked(privateFetch)
      .mockResolvedValueOnce(
        Response.json([first, second, { ...last, revision: 6 }])
      )
      .mockResolvedValueOnce(Response.json([first, second, last]))
    const { queue } = reconnect()
    await vi.waitFor(() => expect(queue.snapshot().issue).toBe('retry'))
    expect(queue.snapshot().pending).toBe(3)
    await expect(queue.cancelUnsent(uuid(3))).resolves.toBe(false)
    await vi.advanceTimersByTimeAsync(2_000)
    await vi.waitFor(() => expect(queue.snapshot().pending).toBe(0))
    const calls = vi.mocked(privateFetch).mock.calls
    expect(calls[1]?.[1]?.body).toEqual(calls[0]?.[1]?.body)
  })

  it('replays individually against an older API without losing keys', async () => {
    vi.useFakeTimers()
    vi.mocked(privateFetch)
      .mockResolvedValueOnce(new Response(null, { status: 405 }))
      .mockResolvedValueOnce(Response.json({ revision: 1 }))
      .mockResolvedValueOnce(Response.json({ revision: 2 }))
      .mockResolvedValueOnce(Response.json({ revision: 5 }))
    const { queue, reviews } = reconnect()
    await vi.advanceTimersByTimeAsync(4_000)
    expect(queue.snapshot()).toEqual({ pending: 0, issue: '', conflicts: 0 })
    const calls = vi.mocked(privateFetch).mock.calls.slice(1)
    expect(
      calls.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))
    ).toEqual(reviews.map(({ key }) => key))
  })
})
