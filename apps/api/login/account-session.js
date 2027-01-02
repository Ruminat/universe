import { rememberEmailDelivery } from './account-email-delivery.js'

const sessionStorageKey = 'universe:logout'

// Shared by the web shell and the standalone OAuth and account page.
export function loginDestination(hash, origin) {
  const next = new URLSearchParams(hash.slice(1)).get('next')
  if (next?.startsWith('/') && !next.startsWith('//')) {
    try {
      const url = new URL(next, origin)
      if (
        url.origin === origin &&
        /^\/(?:medicine\/|travel\/|random\/|catalog\/|flashcards\/|p\/[a-z0-9][a-z0-9_-]{0,79}\/)?$/.test(
          url.pathname
        )
      )
        return url
    } catch {}
  }
  return new URL('/', origin)
}

export function googleStartHref() {
  let next = '/'
  if (location.pathname === '/api/oauth/authorize' && location.search) {
    next = location.pathname + location.search
  } else if (location.hash) {
    next = loginDestination(location.hash, location.origin).pathname
  } else if (location.pathname !== '/login') {
    next = loginDestination(
      '#next=' + encodeURIComponent(location.pathname),
      location.origin
    ).pathname
  }
  return next === '/'
    ? '/api/login/google/start'
    : '/api/login/google/start?next=' + encodeURIComponent(next)
}

function notifySessionChanged(context, signedIn) {
  try {
    const generation = crypto.randomUUID()
    localStorage.setItem(
      sessionStorageKey,
      signedIn
        ? 'login.' + generation + '.' + (context || '')
        : context
          ? generation + ':' + context
          : generation
    )
  } catch {}
}

export function clearFlashcardQueue(userId) {
  if (!userId) return
  const scope = `universe:flashcards:v1.${userId}`
  try {
    for (const key of Object.keys(localStorage)) {
      if (
        key.startsWith(scope + ':review:') ||
        key.startsWith(scope + ':review2:')
      )
        localStorage.removeItem(key)
    }
    for (const suffix of ['mode', 'next', 'lease'])
      localStorage.removeItem(`${scope}:${suffix}`)
  } catch {}
}

export function notifySignedIn(account) {
  notifySessionChanged(account.context, true)
}

export function notifySignedOut(account) {
  notifySessionChanged(account.context)
  clearFlashcardQueue(account.userId)
  rememberEmailDelivery()
  if (!account.userId || account.legacyOwner) {
    try {
      for (const key of [
        'folds',
        'folds-pending',
        'kb:folds',
        'kb:folds-pending',
        'universe:vault-folded'
      ])
        localStorage.removeItem(key)
    } catch {}
  }
}

export async function revokeSession(account, action) {
  const headers = { 'Content-Type': 'application/json' }
  if (account.context) headers['X-Universe-Session'] = account.context
  try {
    const response = await fetch('/api/login/' + action, {
      method: 'POST',
      headers,
      body: '{}',
      cache: 'no-store',
      redirect: 'error',
      keepalive: true,
      signal: AbortSignal.timeout(12_000)
    })
    if (!response.ok && response.status !== 401) await readResult(response)
  } catch (error) {
    // The server may have revoked the session before the response was lost.
    const check = await fetch('/api/login/session', {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000)
    })
    if (
      check.status === 401 ||
      (check.ok && (await check.json()).authenticated === false)
    )
      return
    throw error
  }
}

export function loginRequest(path, signal, init) {
  return fetch('/api/login/' + path, {
    ...init,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)])
  })
}

export function postLogin(path, body, signal) {
  return loginRequest(path, signal, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
}

export async function readResult(response) {
  if (response.ok) return response.status === 204 ? undefined : response.json()
  const message = (await response.text()).trim()
  throw new Error(message || 'Не удалось выполнить запрос. Попробуйте ещё раз.')
}

export function report(error) {
  if (isConnectionError(error))
    return 'Нет связи с сервером. Попробуйте ещё раз.'
  return error instanceof Error ? error.message : 'Не удалось выполнить запрос.'
}

export function isConnectionError(error) {
  return error instanceof TypeError || error?.name === 'TimeoutError'
}

export function watchTabSignIn(signal, isIdle, onSession) {
  window.addEventListener(
    'storage',
    (event) => {
      if (
        !isIdle() ||
        event.key !== sessionStorageKey ||
        !event.newValue?.startsWith('login.')
      )
        return
      const context = event.newValue.split('.')[2]
      if (!context) return
      void resumeTabSignIn(context, event.newValue, signal, isIdle, onSession)
    },
    { signal }
  )
}

async function resumeTabSignIn(context, generation, signal, isIdle, onSession) {
  let account
  let currentGeneration
  try {
    account = await readResult(await loginRequest('session', signal))
    currentGeneration = localStorage.getItem(sessionStorageKey)
  } catch {
    return
  }
  if (
    isIdle() &&
    account?.authenticated === true &&
    account.context === context &&
    currentGeneration === generation
  ) {
    await onSession(account)
  }
}
