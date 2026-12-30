import {
  loginDestination,
  mountEmailCode,
  mountSettings,
  notifySignedIn,
  notifySignedOut,
  revokeSession
} from '/api/login/account.js'

const emailForm = document.querySelector('#email-form')
const codeForm = document.querySelector('#code-form')
const inviteRequired = document.querySelector('#invite-required')
const root = document.querySelector('.universe-account')
const lifetime = new AbortController()
const status = document.querySelector('#status')
let busy = false
let sessionContext = ''
let consentScope = ''
const connectingMCP = location.pathname === '/api/oauth/authorize'
const oauthClientNames = {
  chatgpt: 'ChatGPT',
  claude: 'Claude Code',
  antigravity: 'Antigravity',
  codex: 'Codex'
}
const clientName =
  oauthClientNames[new URLSearchParams(location.search).get('client_id')] ??
  'MCP-клиент'
const consentURL = '/api/v1/oauth/consent' + location.search

if (connectingMCP) {
  document.title = `Подключение ${clientName} · Universe`
  document.querySelector('#page-title').textContent = `Подключить ${clientName}`
  document.querySelector('#login-description').textContent =
    `Войди в Universe, чтобы выбрать аккаунт для ${clientName}.`
  for (const el of document.querySelectorAll('[data-oauth-client]'))
    el.textContent = clientName
}

async function showConsent(context) {
  const response = await fetch(consentURL, {
    headers: { 'X-Universe-Session': context },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000)
  })
  if (!response.ok)
    throw new Error('Не удалось проверить аккаунт. Обнови страницу.')
  const { email, scope } = await response.json()
  consentScope = scope
  const fullAccess = scope === 'manage:universe'
  const read = scope === 'read:universe'
  const travel = scope === 'read:travel'
  document.querySelector('#consent-title').textContent = fullAccess
    ? 'Доступ к разделам Universe'
    : travel
      ? 'Чтение поездок'
      : read
        ? 'Чтение всех разделов Universe'
        : 'Разбор документов'
  document.querySelector('#consent-full').hidden = !fullAccess
  document.querySelector('#consent-sort').hidden = scope !== 'sort:documents'
  document.querySelector('#consent-read').hidden = !read
  document.querySelector('#consent-travel').hidden = !travel
  emailForm.hidden = true
  codeForm.hidden = true
  if (inviteRequired) inviteRequired.hidden = true
  document.querySelector('#page-title').textContent = `Подключить ${clientName}`
  const description = document.querySelector('#login-description')
  description.textContent = 'Аккаунт Universe · ' + email
  description.hidden = false
  document.querySelector('#codex-consent').hidden = false
}

for (const [id, allow] of [
  ['codex-allow', true],
  ['codex-deny', false]
]) {
  document.getElementById(id).addEventListener('click', () => {
    void run(async () => {
      const response = await fetch(consentURL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Universe-Session': sessionContext
        },
        body: JSON.stringify(
          consentScope === 'read:universe'
            ? { allow, scope: consentScope }
            : { allow }
        ),
        signal: AbortSignal.timeout(10_000)
      })
      if (!response.ok) {
        if (response.status === 401) {
          location.reload()
          return
        }
        throw new Error('Не удалось подтвердить выбор. Попробуй ещё раз.')
      }
      const { redirect } = await response.json()
      location.replace(redirect)
    })
  })
}

async function run(action) {
  if (busy) return
  busy = true
  document.querySelectorAll('button').forEach((b) => {
    b.disabled = true
  })
  status.textContent = ''
  try {
    await action()
  } catch (error) {
    status.textContent =
      error instanceof Error ? error.message : 'Нет связи. Попробуй ещё раз.'
  } finally {
    busy = false
    document.querySelectorAll('button').forEach((b) => {
      b.disabled = false
    })
  }
}

function sessionGeneration() {
  try {
    return localStorage.getItem('universe:logout')
  } catch {
    return null
  }
}

const contentDatabasePrefix = 'universe-cards.'

// The web writes the name here before it opens a session database.
function contentDirectory(removeName) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('universe-card-cache-directory', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('sessions')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(
        'sessions',
        removeName ? 'readwrite' : 'readonly'
      )
      const store = tx.objectStore('sessions')
      const request = removeName ? store.delete(removeName) : store.getAllKeys()
      tx.oncomplete = () => {
        db.close()
        resolve(request.result)
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error)
      }
    }
  })
}

async function deleteContentDatabase(name) {
  await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
  await contentDirectory(name)
}

async function clearContentDatabases(generation) {
  const names = new Set()
  try {
    for (const name of await contentDirectory())
      if (typeof name === 'string' && name.startsWith(contentDatabasePrefix))
        names.add(name)
  } catch {}
  try {
    for (const { name } of await indexedDB.databases())
      if (name?.startsWith(contentDatabasePrefix)) names.add(name)
  } catch {}
  if (generation !== sessionGeneration()) return
  await Promise.all(Array.from(names, deleteContentDatabase))
}

const contentCachePrefix = 'universe-content-v1'

async function clearContentCaches(generation) {
  const removeLegacy = async () => {
    if (generation !== sessionGeneration()) return
    const names = await caches.keys()
    await Promise.all(
      names
        .filter(
          (key) =>
            key === contentCachePrefix ||
            key.startsWith(contentCachePrefix + '.')
        )
        .map((key) => caches.delete(key))
    )
  }
  await Promise.allSettled([
    clearContentDatabases(generation),
    navigator.locks
      ? navigator.locks.request(contentCachePrefix, removeLegacy)
      : removeLegacy()
  ])
}

async function clearSigningOutCache(context) {
  let timer
  try {
    const names = [contentCachePrefix]
    if (context) names.push(contentCachePrefix + '.' + context)
    // The global lock protects namespace discovery. These exact names can be retired directly.
    await Promise.race([
      Promise.allSettled([
        ...(context
          ? [deleteContentDatabase(contentDatabasePrefix + context)]
          : []),
        ...names.map(async (name) => caches.delete(name))
      ]),
      new Promise((resolve) => {
        timer = setTimeout(resolve, 300)
      })
    ])
  } catch {
    // The signed-out login page retries cleanup if browser storage was unavailable.
  } finally {
    clearTimeout(timer)
  }
}

const retiredContext = sessionGeneration()?.split(':')[1]
if (retiredContext) void clearSigningOutCache(retiredContext)
const retrySession = document.querySelector('#retry-session')
const sessionPending = document.querySelector('#session-pending')
const sessionLabel = sessionPending.querySelector('.session-loader-label')
let retryTimer
let retryingConsent = false
async function loadConsent() {
  const generation = sessionGeneration()
  retryingConsent = true
  retrySession.hidden = true
  sessionPending.hidden = false
  sessionLabel.textContent = `Загружаем разрешения ${clientName}`
  status.textContent = ''
  retrySession.before(status)
  emailForm.hidden = true
  codeForm.hidden = true
  if (inviteRequired) inviteRequired.hidden = true
  try {
    await showConsent(sessionContext)
    if (generation !== sessionGeneration()) {
      location.reload()
      return
    }
    retryingConsent = false
    document.getElementById('codex-allow').focus()
  } catch {
    status.textContent = `Вход выполнен. Не удалось загрузить разрешения ${clientName}.`
    retrySession.hidden = false
    retrySession.focus()
  } finally {
    sessionPending.hidden = true
  }
}
async function loadAccount(autoRetry = true) {
  clearTimeout(retryTimer)
  retrySession.hidden = true
  sessionPending.hidden = false
  sessionLabel.textContent = 'Проверяем сессию'
  status.textContent = ''
  const generation = sessionGeneration()
  try {
    const response = await fetch('/api/login/session', {
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000)
    })
    if (!response.ok) throw new Error('Не удалось проверить сессию.')
    const result = await response.json()
    if (typeof result?.authenticated !== 'boolean')
      throw new Error('Не удалось проверить сессию.')
    if (generation !== sessionGeneration()) {
      location.reload()
      return
    }
    if (result.authenticated) {
      sessionContext = result.context || ''
      if (connectingMCP) {
        await loadConsent()
        return
      }
      emailForm.hidden = true
      codeForm.hidden = true
      document.title = 'Настройки · Universe'
      document.querySelector('#page-title').hidden = true
      document.querySelector('#login-description').hidden = true
      mountSettings(
        root,
        result,
        (path, init) => {
          const headers = new Headers(init.headers)
          if (sessionContext) headers.set('X-Universe-Session', sessionContext)
          return fetch(path, {
            ...init,
            headers,
            cache: 'no-store',
            redirect: 'error'
          })
        },
        async (action) => {
          await revokeSession(result, action)
          if (generation !== sessionGeneration()) {
            location.replace('/login' + location.hash)
            return
          }
          notifySignedOut(result)
          await clearSigningOutCache(sessionContext)
          location.replace('/login' + location.hash)
        },
        lifetime.signal
      )
    } else {
      mountEmailCode(
        root,
        async (verified, otherTab) => {
          if (!otherTab) notifySignedIn(verified)
          if (connectingMCP) {
            sessionContext = verified.context || ''
            await loadConsent()
          } else
            location.replace(loginDestination(location.hash, location.origin))
        },
        lifetime.signal,
        undefined,
        undefined,
        Boolean(result.googleEnabled)
      )
      void clearContentCaches(generation)
    }
  } catch (error) {
    status.textContent =
      error instanceof TypeError || error?.name === 'TimeoutError'
        ? 'Нет связи с сервером.'
        : 'Не удалось проверить аккаунт.'
    retrySession.hidden = false
    if (autoRetry && navigator.onLine)
      retryTimer = setTimeout(() => void loadAccount(false), 1500)
  } finally {
    sessionPending.hidden = true
  }
}
function retry() {
  if (retrySession.hidden) return
  if (retryingConsent) void loadConsent()
  else void loadAccount()
}
retrySession.addEventListener('click', retry)
window.addEventListener('online', retry)
void loadAccount()
