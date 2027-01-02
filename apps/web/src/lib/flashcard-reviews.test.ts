import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notifySignedOut } from '../../../api/login/account.js'
import { privateFetch, privateSession, SESSION_ENDED } from './private-api'
import type * as PrivateAPI from './private-api'
import { hasPendingReviews, reviewScope } from './flashcard-storage'
import { flashcardReviews, reviewLimit } from './flashcard-reviews'

vi.mock(import('./private-api'), async (original) => ({
  ...(await original()),
  privateFetch: vi.fn<typeof privateFetch>(),
  privateSession: vi.fn<typeof privateSession>()
}))

vi.mock(import('./flashcard-storage'), async (original) => ({
  ...(await original()),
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
let windowEvents: EventTarget

beforeEach(() => {
  online = true
  windowEvents = new EventTarget()
  const storage = createStorage()
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', {
    get setTimeout() {
      return globalThis.setTimeout
    },
    get clearTimeout() {
      return globalThis.clearTimeout
    },
    addEventListener: windowEvents.addEventListener.bind(windowEvents)
  })
  vi.stubGlobal('document', new EventTarget())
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
  it('reverifies the session on reconnect when the back-cache check failed offline', async () => {
    online = false
    const scope = reviewScope()
    const queue = flashcardReviews()
    queue.start()
    const key = uuid(98)
    expect(queue.enqueue({ id: 13, key, revision: 2, rating: 'again' })).toBe(
      true
    )

    vi.mocked(reviewScope).mockReturnValue(undefined)
    vi.mocked(privateSession).mockRejectedValueOnce(new TypeError('offline'))
    windowEvents.dispatchEvent(new Event('pageshow'))
    expect(privateSession).toHaveBeenCalledTimes(1)
    expect(privateFetch).not.toHaveBeenCalled()

    online = true
    vi.mocked(privateSession).mockImplementationOnce(async () => {
      vi.mocked(reviewScope).mockReturnValue(scope)
      return { authenticated: true }
    })
    vi.mocked(privateFetch).mockResolvedValueOnce(
      Response.json({ revision: 3 })
    )
    windowEvents.dispatchEvent(new Event('online'))

    await vi.waitFor(() => expect(queue.snapshot().pending).toBe(0))
    expect(privateSession).toHaveBeenCalledTimes(2)
    expect(privateFetch).toHaveBeenCalledTimes(1)
  })

  it('recovers a deleted undo receipt from the tab that drains the queue', async () => {
    const scope = reviewScope()!
    online = false
    const origin = flashcardReviews()
    origin.start()
    const key = uuid(8)
    expect(
      origin.enqueue({
        id: 13,
        key,
        revision: 2,
        rating: 'undo',
        reviewKey: uuid(7),
        mode: 'practice'
      })
    ).toBe(true)
    expect(origin.snapshot().pending).toBe(1)

    // Reset the singleton to model an independent tab sharing only storage.
    vi.mocked(reviewScope).mockReturnValue('other-account')
    flashcardReviews()
    vi.mocked(reviewScope).mockReturnValue(scope)
    vi.mocked(privateFetch).mockResolvedValueOnce(
      Response.json([{ key, status: 'undone-deleted' }])
    )
    online = true
    const sender = flashcardReviews()
    sender.start()
    await vi.waitFor(() => expect(sender.snapshot().pending).toBe(0))
    expect(hasPendingReviews(scope)).toBe(false)
    expect(origin.snapshot().pending).toBe(1)

    windowEvents.dispatchEvent(
      Object.assign(new Event('storage'), {
        key: `${scope}:review2:${key}`
      })
    )
    expect(origin.snapshot()).toMatchObject({
      pending: 0,
      deletedUndoKeys: [key]
    })
    expect(privateFetch).toHaveBeenCalledTimes(1)
  })

  it('keeps an extended practice rating in the batch format after a clock change', async () => {
    vi.useFakeTimers()
    const answeredAt = '2026-06-01T23:59:59.000Z'
    vi.setSystemTime(new Date(answeredAt))
    online = false
    const queue = flashcardReviews()
    const key = uuid(10)
    const review = {
      id: 13,
      key,
      revision: 2,
      rating: 'remember',
      mode: 'practice',
      answeredAt
    } as const
    expect(queue.enqueue(review)).toBe(true)
    expect(Object.keys(localStorage)).toContain(
      `${reviewScope()}:review2:${key}`
    )

    const sentAt = '2026-06-02T01:00:01.000Z'
    vi.setSystemTime(new Date(sentAt))
    vi.mocked(privateFetch).mockResolvedValueOnce(
      Response.json([{ key, status: 'saved', revision: 2 }])
    )
    online = true
    queue.retry()

    await vi.waitFor(() => expect(queue.snapshot().pending).toBe(0))
    expect(queue.snapshot().conflicts).toBe(0)
    expect(privateFetch).toHaveBeenCalledExactlyOnceWith(
      '/api/v1/flashcards/reviews',
      expect.objectContaining({
        body: JSON.stringify({
          sentAt,
          clockUncertainKeys: [key],
          reviews: [review]
        })
      })
    )
  })

  it('acknowledges an undo after deletion without a revision or conflict', async () => {
    const queue = flashcardReviews()
    const key = uuid(11)
    vi.mocked(privateFetch).mockResolvedValueOnce(
      Response.json([{ key, status: 'undone-deleted' }])
    )
    expect(
      queue.enqueue({
        id: 13,
        key,
        revision: 2,
        rating: 'undo',
        reviewKey: uuid(10),
        activityUndo: true
      })
    ).toBe(true)
    await vi.waitFor(() => expect(queue.snapshot().pending).toBe(0))
    expect(queue.snapshot()).toMatchObject({
      conflicts: 0,
      deletedUndoKeys: [key]
    })
  })

  it('keeps a review after a 401 and resumes only for its verified account', async () => {
    vi.useFakeTimers()
    const scope = reviewScope()
    const key = uuid(12)
    const name = `${scope}:review2:${key}`
    vi.mocked(privateFetch).mockImplementationOnce(async () => {
      vi.mocked(reviewScope).mockReturnValue(undefined)
      document.dispatchEvent(new Event(SESSION_ENDED))
      return new Response(null, { status: 401 })
    })
    const queue = flashcardReviews()
    queue.start()
    expect(
      queue.enqueue({
        id: 13,
        key,
        revision: 2,
        rating: 'again',
        mode: 'practice',
        answeredAt: new Date().toISOString()
      })
    ).toBe(true)
    await vi.waitFor(() => expect(queue.active()).toBe(false))
    expect(localStorage.getItem(name)).not.toBeNull()
    vi.mocked(reviewScope).mockReturnValue('other-account')
    flashcardReviews().retry()
    expect(privateFetch).toHaveBeenCalledTimes(1)

    vi.mocked(reviewScope).mockReturnValue(scope)
    vi.mocked(privateFetch).mockResolvedValueOnce(
      Response.json([{ key, status: 'saved', revision: 2 }])
    )
    flashcardReviews().retry()
    await vi.advanceTimersByTimeAsync(1_050)
    expect(localStorage.getItem(name)).toBeNull()
    expect(privateFetch).toHaveBeenCalledTimes(2)
  })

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
    expect(queue.snapshot().failedUndoKeys).toEqual([uuid(2)])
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
    expect(queue.snapshot()).toEqual({
      pending: 0,
      issue: '',
      conflicts: 0,
      savedUndoKeys: [uuid(2)]
    })
    const calls = vi.mocked(privateFetch).mock.calls.slice(1)
    expect(
      calls.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))
    ).toEqual(reviews.map(({ key }) => key))
  })
})

it('clears both queues at explicit logout even without a mounted queue', () => {
  const accountScope = 'universe:flashcards:v1.first'
  const otherScope = 'universe:flashcards:v1.second'
  localStorage.setItem(`${accountScope}:review:${uuid(1)}`, 'legacy')
  localStorage.setItem(`${accountScope}:review2:${uuid(2)}`, 'extended')
  localStorage.setItem(
    `${accountScope}:review2:${uuid(3)}`,
    'undo-receipt:saved:0'
  )
  localStorage.setItem(`${accountScope}:mode`, 'practice')
  localStorage.setItem(`${otherScope}:review2:${uuid(2)}`, 'other account')

  notifySignedOut({ userId: 'first', context: 'first-context' })

  expect(
    Object.keys(localStorage).filter((key) => key.startsWith(accountScope))
  ).toEqual([])
  expect(localStorage.getItem(`${otherScope}:review2:${uuid(2)}`)).toBe(
    'other account'
  )
})

it('handles an older tab’s explicit logout after a 401 without treating a login as logout', async () => {
  vi.resetModules()
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  const session = await vi.importActual<typeof PrivateAPI>('./private-api')
  fetch.mockResolvedValueOnce(
    Response.json({
      authenticated: true,
      userId: 'first',
      context: 'first-context'
    })
  )
  await session.privateSession()

  const review = `universe:flashcards:v1.first:review2:${uuid(3)}`
  localStorage.setItem(review, 'extended')
  fetch.mockResolvedValueOnce(new Response(null, { status: 401 }))
  await expect(
    session.privateFetch('/api/v1/flashcards/activity')
  ).rejects.toMatchObject({ status: 401 })
  expect(localStorage.getItem(review)).toBe('extended')

  function publishGeneration(generation: string) {
    localStorage.setItem(session.SESSION_STORAGE_KEY, generation)
    windowEvents.dispatchEvent(
      Object.assign(new Event('storage'), {
        key: session.SESSION_STORAGE_KEY,
        newValue: generation
      })
    )
  }
  publishGeneration('login.new-generation.first-context')
  expect(localStorage.getItem(review)).toBe('extended')
  publishGeneration('retired-generation:first-context')
  expect(localStorage.getItem(review)).toBeNull()
})
