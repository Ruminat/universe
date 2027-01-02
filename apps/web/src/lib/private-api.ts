import {
  openContentStore,
  clearOtherContentStores,
  clearSessionContentStore,
  type ContentStore
} from './content-store'
import {
  clearFlashcardQueue,
  notifySignedOut,
  revokeSession,
  type LogoutAction
} from '../../../api/login/account.js'

export const SESSION_ENDED = 'universe:session-ended'
export const SESSION_STARTED = 'universe:session-started'
export const SESSION_STORAGE_KEY = 'universe:logout'
let contentCache: ContentStore | undefined
let preparingCache: Promise<void> | undefined
let cacheLifetime = 0
let suspended = false
let pinnedGeneration: string | undefined

function sessionGeneration() {
  try {
    return localStorage.getItem(SESSION_STORAGE_KEY) ?? ''
  } catch {
    return undefined
  }
}

async function initializeContentCache(
  current: PrivateSession,
  generation: string | undefined
) {
  const context = current.context
  if (
    suspended ||
    !context ||
    (!current.userId && !current.email) ||
    generation === undefined
  )
    return
  const lifetime = cacheLifetime
  const active = () =>
    !ended && lifetime === cacheLifetime && generation === sessionGeneration()
  try {
    const store = await openContentStore(context, active)
    if (!active()) {
      store?.close()
      return
    }
    contentCache = store
  } catch {
    // Private browsing and storage quotas can disable the persistent cache.
  }
  void clearOtherContentStores(active, context).catch(() => {})
}

export type PrivateSession = {
  authenticated: boolean
  userId?: string
  email?: string
  context?: string
  canInvite?: boolean
  admin?: boolean
  legacyOwner?: boolean
  googleEnabled?: boolean
}

let googleLoginEnabled = false
export function isGoogleLoginEnabled() {
  return googleLoginEnabled
}

let session: PrivateSession | undefined
let pendingSession: Promise<PrivateSession> | undefined
let ended = false
let sessionEpoch = 0
let recheckSession = false
let pendingLogout: Promise<void> | undefined
let expectedSession: PrivateSession | undefined
let lastVerifiedFlashcardAccount:
  { userId: string; context: string } | undefined

function clearSignedOutFlashcards(generation: string | undefined) {
  const retired = lastVerifiedFlashcardAccount
  if (!retired || !generation || generation.startsWith('login.')) return
  const separator = generation.indexOf(':')
  if (separator < 0 || generation.slice(separator + 1) !== retired.context)
    return
  clearFlashcardQueue(retired.userId)
  lastVerifiedFlashcardAccount = undefined
}

function requireSessionCheck() {
  sessionEpoch++
  pendingSession = undefined
  recheckSession = true
}

export function logoutSession(account: PrivateSession, action: LogoutAction) {
  if (pendingLogout) return pendingLogout
  const generation = pinnedGeneration
  if (account !== session || generation !== sessionGeneration())
    return Promise.reject(new PrivateAPIError(401))
  requireSessionCheck()
  const logout = revokeSession(account, action)
    .then(() => {
      if (
        generation === sessionGeneration() &&
        (!session || account === session)
      ) {
        notifySignedOut(account)
        endSession()
      }
    })
    .finally(() => {
      if (pendingLogout === logout) pendingLogout = undefined
    })
  pendingLogout = logout
  return logout
}

export function endSession(anonymousGeneration?: string) {
  if (ended) return
  ended = true
  sessionEpoch++
  cacheLifetime++
  void clearContentCache(anonymousGeneration)
  session = undefined
  pendingSession = undefined
  pendingLogout = undefined
  preparingCache = undefined
  pinnedGeneration = undefined
  const expected = expectedSession
  expectedSession = undefined
  document.dispatchEvent(new CustomEvent(SESSION_ENDED, { detail: expected }))
}

export function startVerifiedSession(verified: PrivateSession) {
  if (!ended) endSession()
  sessionEpoch++
  ended = false
  expectedSession = verified
  document.dispatchEvent(new Event(SESSION_STARTED))
}

if (typeof window !== 'undefined') {
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      clearSignedOutFlashcards(sessionGeneration())
      requireSessionCheck()
    }
    suspended = false
    const retired = sessionGeneration()?.split(':')[1]
    if (retired) void clearSessionContentStore(retired).catch(() => {})
  })
  window.addEventListener('pagehide', (event) => {
    if (event.persisted && pendingSession) requireSessionCheck()
    suspended = true
    cacheLifetime++
    contentCache?.close()
    contentCache = undefined
    preparingCache = undefined
  })
  window.addEventListener('storage', (event) => {
    if (
      event.key === SESSION_STORAGE_KEY &&
      event.newValue === sessionGeneration()
    ) {
      clearSignedOutFlashcards(event.newValue)
      endSession()
    }
  })
}

export class PrivateAPIError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfter: string | null = null
  ) {
    super(`Private API HTTP ${status}`)
  }
}

export async function privateSession(): Promise<PrivateSession> {
  if (pendingLogout) {
    const account = session
    await pendingLogout.catch(() => {})
    if (account !== session) throw new PrivateAPIError(401)
  }
  if (ended) throw new PrivateAPIError(401)
  if (session && pinnedGeneration !== sessionGeneration()) {
    clearSignedOutFlashcards(sessionGeneration())
    endSession()
    throw new PrivateAPIError(401)
  }
  if (session && !recheckSession) return session
  if (pendingSession) return pendingSession
  const epoch = sessionEpoch
  pendingSession = (async () => {
    const generation = sessionGeneration()
    const response = await fetch('/api/login/session', {
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000)
    })
    if (epoch !== sessionEpoch) throw new PrivateAPIError(401)
    if (response.status === 401) endSession(generation)
    if (!response.ok)
      throw new PrivateAPIError(
        response.status,
        response.headers.get('Retry-After')
      )
    const current = (await response.json()) as PrivateSession
    if (epoch !== sessionEpoch) throw new PrivateAPIError(401)
    if (typeof current?.authenticated !== 'boolean')
      throw new Error('Invalid session response')
    googleLoginEnabled = Boolean(current.googleEnabled)
    if (!current.authenticated || generation !== sessionGeneration()) {
      endSession(current.authenticated === false ? generation : undefined)
      throw new PrivateAPIError(401)
    }
    const previous = expectedSession ?? session
    if (
      previous &&
      (previous.context !== current.context ||
        previous.userId !== current.userId ||
        previous.email !== current.email)
    ) {
      endSession()
      throw new PrivateAPIError(401)
    }
    expectedSession = undefined
    recheckSession = false
    session ??= current
    if (current.userId && current.context)
      lastVerifiedFlashcardAccount = {
        userId: current.userId,
        context: current.context
      }
    pinnedGeneration = generation
    preparingCache ??= initializeContentCache(current, generation)
    return session
  })().finally(() => {
    if (epoch === sessionEpoch) pendingSession = undefined
  })
  return pendingSession
}

async function clearContentCache(anonymousGeneration?: string) {
  contentCache?.close()
  contentCache = undefined
  const context = session?.context
  try {
    if (context) {
      try {
        await clearSessionContentStore(context)
      } catch {
        // A browser can briefly deny access as the old store closes.
        window.setTimeout(
          () => void clearSessionContentStore(context).catch(() => {}),
          500
        )
      }
    } else if (anonymousGeneration !== undefined)
      await clearOtherContentStores(
        () => anonymousGeneration === sessionGeneration()
      )
  } catch {}
}

// Browser storage is optional even when another tab holds its lock or the disk stalls.
export async function optionalCacheOperation<T>(
  operation: Promise<T>,
  timeout = 300
) {
  let timer: number | undefined
  try {
    return await Promise.race([
      operation,
      new Promise<undefined>((resolve) => {
        timer = window.setTimeout(resolve, timeout)
      })
    ])
  } catch {
    return undefined
  } finally {
    window.clearTimeout(timer)
  }
}

export async function openContentCache(
  scope?: 'vault'
): Promise<ContentStore | undefined> {
  // File-backed sessions have a verified email and a per-login context, but no user ID.
  if (ended || suspended || !session || (!session.userId && scope !== 'vault'))
    return
  const opening = (preparingCache ??= initializeContentCache(
    session,
    pinnedGeneration
  ))
  await opening
  return opening === preparingCache ? contentCache : undefined
}

export function accountStorageKey(key: string) {
  if (!session || ended) return undefined
  return session.userId ? `${key}.${session.userId}` : key
}

export function verifiedAccountStorageKey(key: string) {
  if (suspended || recheckSession || pinnedGeneration !== sessionGeneration())
    return undefined
  return accountStorageKey(key)
}

export function mayMigrateLegacyStorage() {
  return Boolean(session && !ended && (session.legacyOwner || !session.userId))
}

export async function privateFetch(path: string, init: RequestInit = {}) {
  const pinned = await privateSession()
  if (pinned !== session || ended) throw new PrivateAPIError(401)
  init.signal?.throwIfAborted()
  const headers = new Headers(init.headers)
  if (pinned.context) headers.set('X-Universe-Session', pinned.context)
  const response = await fetch(path, {
    ...init,
    headers,
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error'
  })
  init.signal?.throwIfAborted()
  if (pinned !== session || ended) throw new PrivateAPIError(401)
  if (response.status === 401) endSession()
  if (ended) throw new PrivateAPIError(401)
  return response
}

export async function requestPrivate(path: string, init?: RequestInit) {
  const response = await privateFetch(path, init)
  if (!response.ok)
    throw new PrivateAPIError(
      response.status,
      response.headers.get('Retry-After')
    )
  return response
}
