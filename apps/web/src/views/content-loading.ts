import { PrivateAPIError } from '../lib/private-api'

type Failure = 'network' | 'timeout' | 'server' | 'rate-limit' | 'unexpected'
type LoginReason = 'session' | 'access'

export type ContentState =
  | { kind: 'paused' | 'ready' | 'offline' }
  | { kind: 'loading'; controller: AbortController; retry: boolean }
  | { kind: 'retrying'; timer: number; manual: boolean }
  | { kind: 'cooldown'; timer: number }
  | { kind: 'error'; failure: Failure }
  | { kind: 'login'; reason: LoginReason }

const retryDelays = [1000, 3000]
const loadTimeout = 12_000

function failureType(error: unknown): Failure {
  if (error instanceof DOMException && error.name === 'TimeoutError')
    return 'timeout'
  if (error instanceof TypeError) return 'network'
  if (error instanceof PrivateAPIError) {
    if (error.status === 429) return 'rate-limit'
    if (error.status === 408) return 'timeout'
    if ([409, 500, 502, 503, 504].includes(error.status)) return 'server'
  }
  return 'unexpected'
}

function retryAfter(error: unknown) {
  if (!(error instanceof PrivateAPIError) || !error.retryAfter) return 0
  const value = error.retryAfter.trim()
  const delay = /^\d+$/.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - Date.now()
  return Number.isFinite(delay) ? Math.max(0, delay) : 0
}

export function createContentLoader(
  load: (signal: AbortSignal) => Promise<void>,
  conceal: () => void,
  show: (state: ContentState) => void,
  canReadOffline: () => boolean,
  attemptTimeout = loadTimeout
) {
  let state: ContentState = { kind: 'paused' }
  let retryNotBefore = 0
  let exhausted: Failure | undefined

  function transition(next: ContentState) {
    if (state.kind === 'loading') state.controller.abort()
    if (state.kind === 'retrying' || state.kind === 'cooldown')
      window.clearTimeout(state.timer)
    state = next
    show(state)
  }

  function login(reason: LoginReason) {
    if (
      state.kind === 'login' &&
      (state.reason === reason || reason === 'access')
    )
      return
    conceal()
    transition({ kind: 'login', reason })
  }

  function pause() {
    if (state.kind === 'login') return
    conceal()
    transition({ kind: 'paused' })
  }

  function offline() {
    if (state.kind === 'login' || state.kind === 'offline') return
    transition({ kind: 'offline' })
  }

  function refresh(manual = false, beforeLoad?: () => void) {
    if (
      state.kind === 'login' ||
      state.kind === 'loading' ||
      state.kind === 'cooldown'
    )
      return
    if (state.kind === 'retrying' && !(manual && state.manual)) return
    beforeLoad?.()
    void attemptLoad(0, manual)
  }

  function scheduleRetry(at: number, next: number | Failure) {
    const timer = window.setTimeout(
      () => {
        if (Date.now() < at) scheduleRetry(at, next)
        else if (typeof next === 'number') void attemptLoad(next, true)
        else transition({ kind: 'error', failure: next })
      },
      Math.min(2_147_483_647, Math.max(0, at - Date.now()))
    )
    transition(
      typeof next === 'number'
        ? { kind: 'retrying', timer, manual: retryNotBefore <= Date.now() }
        : { kind: 'cooldown', timer }
    )
  }

  function handleFailure(error: unknown, attempt: number) {
    if (error instanceof PrivateAPIError && error.status === 401) {
      login('session')
      return
    }
    if (error instanceof PrivateAPIError && error.status === 403) {
      login('access')
      return
    }
    if (!navigator.onLine) {
      offline()
      return
    }
    const failure = failureType(error)
    const delay = retryDelays[attempt]
    const now = Date.now()
    const wait = failure === 'unexpected' ? 0 : retryAfter(error)
    retryNotBefore = now + wait
    if (failure !== 'unexpected' && delay !== undefined) {
      scheduleRetry(
        Math.max(retryNotBefore, now + delay + Math.random() * 250),
        attempt + 1
      )
    } else if (wait > 0) {
      exhausted = failure
      scheduleRetry(retryNotBefore, failure)
    } else {
      transition({ kind: 'error', failure })
    }
  }

  async function attemptLoad(attempt: number, retry = attempt > 0) {
    if (!navigator.onLine && !canReadOffline()) {
      offline()
      return
    }
    if (retryNotBefore > Date.now()) {
      scheduleRetry(retryNotBefore, exhausted ?? attempt)
      return
    }
    exhausted = undefined
    const controller = new AbortController()
    transition({ kind: 'loading', controller, retry })
    const timer = window.setTimeout(() => {
      controller.abort(
        new DOMException('Content request timed out', 'TimeoutError')
      )
    }, attemptTimeout)
    try {
      const { signal } = controller
      const interrupted = new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true
        })
      })
      await Promise.race([load(signal), interrupted])
      controller.signal.throwIfAborted()
    } catch (error) {
      if (state.kind !== 'loading' || state.controller !== controller) return
      handleFailure(controller.signal.reason ?? error, attempt)
      return
    } finally {
      window.clearTimeout(timer)
    }
    if (state.kind === 'loading' && state.controller === controller)
      transition({ kind: 'ready' })
  }

  function connectionLost() {
    if (state.kind === 'loading' && canReadOffline()) return
    offline()
  }

  function replaceSnapshot() {
    if (state.kind === 'login') return
    transition({ kind: 'paused' })
    refresh()
  }

  return { refresh, connectionLost, replaceSnapshot, pause, login }
}
