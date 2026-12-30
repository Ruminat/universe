import {
  CACHE_KEY,
  CHANGED_EVENT,
  PENDING_KEY,
  readStored,
  validFoldChanges,
  type FoldState
} from '../lib/fold-state'
import {
  accountStorageKey,
  privateSession,
  PrivateAPIError,
  requestPrivate,
  SESSION_STARTED,
  SESSION_ENDED
} from '../lib/private-api'
import { applyFoldState, createFoldReveal, setOpen } from './fold-dom'

export function initFoldSync() {
  let sessionEnded = false
  let foldSession = 0
  let cacheKey: string | undefined
  let pendingKey: string | undefined
  const statusEl = document.querySelector<HTMLElement>('.status-sync')!
  const statusText = document.querySelector<HTMLElement>('.status-text')!

  function setStatus(kind: 'ok' | 'saving' | 'offline', text: string) {
    statusEl.dataset.sync = kind
    statusText.textContent = text
    document.querySelector('.status-announcement')!.textContent = text
  }

  function writeCache(nextState: FoldState) {
    try {
      if (cacheKey) localStorage.setItem(cacheKey, JSON.stringify(nextState))
    } catch {}
  }

  // Изменения, ещё не принятые сервером, лежат в localStorage: переживают перезагрузку и закрытие страницы.
  // Очередь общая для вкладок, поэтому каждая вкладка снимает из неё только то, что сервер принял от неё самой.
  const readPending = () =>
    pendingKey ? validFoldChanges(readStored(pendingKey)) : {}

  function writePending(queue: FoldState) {
    try {
      if (!pendingKey) return
      if (Object.keys(queue).length)
        localStorage.setItem(pendingKey, JSON.stringify(queue))
      else localStorage.removeItem(pendingKey)
    } catch {}
  }

  function ackPending(sentChanges: FoldState) {
    const queue = readPending()
    for (const k in sentChanges)
      if (queue[k] === sentChanges[k]) delete queue[k]
    writePending(queue)
  }

  let pending: FoldState = {}
  let inflight: FoldState = {}
  let state: FoldState = {}
  let hasLocalLayout = false
  let layoutWaitElapsed = false

  async function loadLocalState() {
    if (cacheKey) return
    const generation = foldSession
    const account = await privateSession()
    if (cacheKey || sessionEnded || generation !== foldSession) return
    cacheKey = accountStorageKey(CACHE_KEY)
    pendingKey = accountStorageKey(PENDING_KEY)
    if (!cacheKey || !pendingKey) return
    if (account.legacyOwner || !account.userId) {
      for (const [oldKey, unscoped, scoped] of [
        ['kb:folds', CACHE_KEY, cacheKey],
        ['kb:folds-pending', PENDING_KEY, pendingKey]
      ] as const) {
        try {
          const previous = {
            ...readStored(oldKey),
            ...readStored(unscoped)
          }
          if (Object.keys(previous).length) {
            localStorage.setItem(
              scoped,
              JSON.stringify({ ...previous, ...readStored(scoped) })
            )
          }
          localStorage.removeItem(oldKey)
          if (scoped !== unscoped) localStorage.removeItem(unscoped)
        } catch {}
      }
    }
    pending = readPending()
    writePending(pending)
    try {
      hasLocalLayout = localStorage.getItem(cacheKey) !== null
    } catch {}
    merge(validFoldChanges(readStored(cacheKey)), false)
  }

  // Серверное состояние поверх локального, но свои неотправленные изменения важнее.
  // Событие — для частей страницы, которые сами рисуют свёрнутость (группы в «Секретах», src/lib/fold-state.ts)
  function merge(remote: FoldState, save = true, animate = false) {
    const previous = state
    state = { ...remote, ...inflight, ...pending }
    applyFoldState(state, previous, animate)
    if (save) writeCache(state)
    document.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: state }))
  }

  // Ответы сервера (и GET, и PATCH — оба возвращают всё состояние) могут прийти не по порядку:
  // применяем ответ, только если он на более поздний запрос, чем уже применённый
  let sent = 0
  let applied = 0
  let remoteStateLoaded = false

  function fresh(n: number) {
    if (n < applied) return false
    applied = n
    remoteStateLoaded = true
    return true
  }

  // Подтягиваем общее состояние с сервера: при загрузке, когда страница снова на экране
  // (вкладка или приложение на телефоне висят в памяти часами) и раз в минуту, пока она открыта
  async function pull() {
    if (sessionEnded || Object.keys(inflight).length) return
    const generation = foldSession
    const n = ++sent
    setStatus('saving', 'Синхронизирую')
    try {
      await loadLocalState()
      if (generation !== foldSession || Object.keys(inflight).length) return
      const response = await requestPrivate('/api/state')
      const remote: FoldState = await response.json()
      if (sessionEnded || generation !== foldSession) return
      const animate = !remoteStateLoaded && layoutWaitElapsed
      if (fresh(n)) merge(remote, true, animate)
      if (Object.keys(pending).length) push()
      else if (!Object.keys(inflight).length)
        setStatus('ok', 'Синхронизировано')
    } catch {
      if (!sessionEnded && generation === foldSession)
        setStatus(
          'offline',
          'Сервер недоступен, сохраняю только на этом устройстве'
        )
    }
  }

  // Изменения отправляем пачкой
  let timer: number | undefined
  let retry: number | undefined
  let batchSize = 200

  function push(keepalive = false) {
    clearTimeout(timer)
    clearTimeout(retry)
    if (
      sessionEnded ||
      !Object.keys(pending).length ||
      Object.keys(inflight).length
    )
      return
    const entries = Object.entries(pending)
    const patch = Object.fromEntries(entries.slice(0, batchSize))
    const generation = foldSession
    const n = ++sent
    inflight = patch
    pending = Object.fromEntries(entries.slice(batchSize))
    setStatus('saving', 'Сохраняю')
    requestPrivate('/api/state', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
      keepalive // запрос долетит, даже если страницу уже закрывают
    })
      .then((r) => r.json())
      .then((remote: FoldState) => {
        if (sessionEnded || generation !== foldSession) return
        inflight = {}
        ackPending(patch)
        if (fresh(n)) merge(remote)
        if (Object.keys(pending).length) push()
        else setStatus('ok', 'Синхронизировано')
      })
      .catch((error: unknown) => {
        if (sessionEnded || generation !== foldSession) return
        inflight = {}
        if (
          error instanceof PrivateAPIError &&
          [400, 413].includes(error.status)
        ) {
          const size = Object.keys(patch).length
          if (size > 1) {
            batchSize = Math.ceil(size / 2)
            pending = { ...patch, ...pending }
            push()
          } else {
            ackPending(patch)
            if (Object.keys(pending).length) push()
            else void pull()
          }
          return
        }
        pending = { ...patch, ...pending }
        setStatus('offline', 'Не сохранилось на сервере, повторю')
        retry = window.setTimeout(push, 10000)
      })
  }

  function record(changes: FoldState) {
    foldReveal.clearPendingIfClosed(changes)
    if (sessionEnded || !pendingKey) return
    changes = validFoldChanges(changes)
    if (!Object.keys(changes).length) return
    state = { ...state, ...changes }
    pending = { ...pending, ...changes }
    writeCache(state)
    writePending({ ...readPending(), ...changes })
    setStatus('saving', 'Сохраняю')
    clearTimeout(timer)
    timer = window.setTimeout(push, 400)
  }

  const foldReveal = createFoldReveal({
    record,
    isRemoteLoaded: () => remoteStateLoaded
  })

  window.foldState = {
    loadLocal: loadLocalState,
    async initialLayout() {
      const generation = foldSession
      await loadLocalState()
      if (hasLocalLayout || remoteStateLoaded || generation !== foldSession)
        return
      let waitTimer: number | undefined
      try {
        await Promise.race([
          initialPull,
          new Promise<void>((resolve) => {
            waitTimer = window.setTimeout(() => {
              if (generation === foldSession) layoutWaitElapsed = true
              resolve()
            }, 450)
          })
        ])
      } finally {
        clearTimeout(waitTimer)
      }
    },
    get: () => state,
    record
  }

  let initialPull = pull()

  document.addEventListener(SESSION_ENDED, () => {
    sessionEnded = true
    foldSession++
    foldReveal.reset()
    cacheKey = pendingKey = undefined
    remoteStateLoaded = false
    hasLocalLayout = layoutWaitElapsed = false
    clearTimeout(timer)
    clearTimeout(retry)
    state = pending = inflight = {}
    setStatus('offline', 'Требуется вход')
  })

  document.addEventListener(SESSION_STARTED, () => {
    sessionEnded = false
    initialPull = pull()
  })

  // Уходим со страницы (переход по меню, сворачивание приложения) — отправляем сразу, не дожидаясь паузы
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') push(true)
    else void pull()
  })
  window.addEventListener('pagehide', () => push(true))
  // Возврат «Назад» из кэша браузера: страница восстановлена как была, состояние надо обновить
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) void pull()
  })
  window.addEventListener('online', () => void pull())
  setInterval(() => {
    if (document.visibilityState === 'visible') void pull()
  }, 60000)
  // Другая вкладка этого браузера что-то свернула. Кэш обратно не пишем — иначе вкладки перекидываются записями
  window.addEventListener('storage', (e) => {
    if (sessionEnded || !cacheKey || e.key !== cacheKey || !e.newValue) return
    try {
      merge(JSON.parse(e.newValue), false)
    } catch {}
  })

  document.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return
      const head = event.target.closest('.fold-head')
      const el = head?.parentElement
      if (!el?.dataset.fold || el.closest('[hidden]')) return
      const open = el.dataset.open !== 'true'
      setOpen(el, open)
      record({ [el.dataset.fold]: open })
    },
    true
  )

  document.addEventListener('change', (event) => {
    const input = event.target
    if (input instanceof HTMLInputElement && input.dataset.stateKey)
      record({ [input.dataset.stateKey]: input.checked })
  })

  document.addEventListener('universe:content-ready', () => {
    applyFoldState(state)
    foldReveal.reveal(true)
  })
  document.addEventListener('universe:reveal', () => foldReveal.reveal(false))
  document.addEventListener('universe:section-changed', () => {
    foldReveal.reset()
  })
  window.addEventListener('hashchange', () => {
    foldReveal.reset()
    foldReveal.reveal(false)
  })
}
