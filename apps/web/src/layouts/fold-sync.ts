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
import {
  ackPendingQueue,
  pendingValues,
  putPending,
  readPendingQueue,
  takePendingBatch,
  withPendingLock,
  writePendingQueue,
  type PendingQueue
} from './fold-pending'
import { pendingChangesLabel } from './sync-status'

export function initFoldSync() {
  let sessionEnded = false
  let foldSession = 0
  let cacheKey: string | undefined
  let pendingKey: string | undefined
  const statusEl = document.querySelector<HTMLElement>('.status-sync')!
  const statusText = document.querySelector<HTMLElement>('.status-text')!
  const pendingText = document.querySelector<HTMLElement>('.status-pending')!
  const retryBtn = document.querySelector<HTMLButtonElement>('.status-retry')!

  function readQueue() {
    return readPendingQueue(pendingKey)
  }

  function unsavedCount() {
    return Object.keys({
      ...pendingValues(readQueue()),
      ...pending,
      ...inflight
    }).length
  }

  function refreshTip() {
    const count = unsavedCount()
    pendingText.hidden = sessionEnded || count === 0
    pendingText.textContent = pendingChangesLabel(count)
    const offline = statusEl.dataset.sync === 'offline' && !sessionEnded
    if (!offline && document.activeElement === retryBtn) statusEl.focus()
    retryBtn.hidden = !offline
  }

  function setStatus(kind: 'ok' | 'saving' | 'offline', text: string) {
    statusEl.dataset.sync = kind
    statusText.textContent = text
    document.querySelector('.status-announcement')!.textContent = text
    refreshTip()
  }

  function writeCache(nextState: FoldState) {
    try {
      if (cacheKey) localStorage.setItem(cacheKey, JSON.stringify(nextState))
    } catch {}
  }

  function syncPendingFromStorage() {
    pending = { ...pendingValues(readQueue()), ...unwritten }
  }

  let pending: FoldState = {}
  let unwritten: FoldState = {}
  let inflight: PendingQueue = {}
  let state: FoldState = {}
  let hasLocalLayout = false
  let layoutWaitElapsed = false
  let flight: Promise<void> | undefined
  let queueWrite: Promise<void> = Promise.resolve()
  let pushAgain = false

  function enqueueQueueWrite(task: () => void) {
    const run = queueWrite.then(() => withPendingLock(pendingKey, task))
    queueWrite = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  async function mutateQueue(mutator: (queue: PendingQueue) => PendingQueue) {
    await enqueueQueueWrite(() => {
      writePendingQueue(pendingKey, mutator(readQueue()))
    })
    syncPendingFromStorage()
  }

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
    await enqueueQueueWrite(() => {
      writePendingQueue(pendingKey, readQueue())
    })
    syncPendingFromStorage()
    try {
      hasLocalLayout = localStorage.getItem(cacheKey) !== null
    } catch {}
    merge(validFoldChanges(readStored(cacheKey)), false)
  }

  // Серверное состояние поверх локального, но свои неотправленные изменения важнее.
  // Событие — для частей страницы, которые сами рисуют свёрнутость (группы в «Секретах», src/lib/fold-state.ts)
  function merge(remote: FoldState, save = true, animate = false) {
    syncPendingFromStorage()
    const previous = state
    state = { ...remote, ...pendingValues(inflight), ...pending }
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

  function runExclusive(task: () => Promise<void>) {
    if (flight) return flight
    flight = task().finally(() => {
      flight = undefined
    })
    return flight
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
      await queueWrite
      if (generation !== foldSession || Object.keys(inflight).length) return
      const response = await requestPrivate('/api/state')
      const remote: FoldState = await response.json()
      if (sessionEnded || generation !== foldSession) return
      const animate = !remoteStateLoaded && layoutWaitElapsed
      if (fresh(n)) merge(remote, true, animate)
      syncPendingFromStorage()
      if (Object.keys(pending).length) await pushNow()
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

  async function withPushLock(
    keepalive: boolean,
    task: () => Promise<void>
  ): Promise<void> {
    const name = pendingKey ?? 'folds-pending'
    if (!navigator.locks) {
      await task()
      return
    }
    await navigator.locks.request(
      name,
      keepalive ? { ifAvailable: true } : {},
      async (lock) => {
        if (!lock) return
        await task()
      }
    )
  }

  async function pushBatches(keepalive: boolean) {
    const generation = foldSession
    while (!sessionEnded && generation === foldSession) {
      await queueWrite
      const queue = readQueue()
      if (!Object.keys(queue).length) {
        syncPendingFromStorage()
        return true
      }
      const patch = takePendingBatch(queue, batchSize)
      const n = ++sent
      inflight = patch
      pending = pendingValues(
        Object.fromEntries(
          Object.entries(queue).filter(([name]) => !(name in patch))
        )
      )
      setStatus('saving', 'Сохраняю')
      try {
        const response = await requestPrivate('/api/state', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(pendingValues(patch)),
          keepalive
        })
        const remote: FoldState = await response.json()
        if (sessionEnded || generation !== foldSession) return false
        inflight = {}
        await mutateQueue((current) => ackPendingQueue(current, patch))
        refreshTip()
        if (fresh(n)) merge(remote)
      } catch (error: unknown) {
        if (sessionEnded || generation !== foldSession) return false
        inflight = {}
        if (
          error instanceof PrivateAPIError &&
          [400, 413].includes(error.status)
        ) {
          const size = Object.keys(patch).length
          if (size > 1) {
            batchSize = Math.ceil(size / 2)
            continue
          }
          await mutateQueue((current) => ackPendingQueue(current, patch))
          continue
        }
        syncPendingFromStorage()
        setStatus('offline', 'Не сохранилось на сервере, повторю')
        retry = window.setTimeout(() => {
          void runExclusive(() => pushNow())
        }, 10000)
        return false
      }
    }
    return false
  }

  async function pushNow(keepalive = false) {
    clearTimeout(timer)
    clearTimeout(retry)
    if (sessionEnded) return
    await queueWrite
    await withPushLock(keepalive, async () => {
      if (sessionEnded || Object.keys(inflight).length) return
      pushAgain = false
      const saved = await pushBatches(keepalive)
      if (!saved) return
      await queueWrite
      if (Object.keys(readQueue()).length || pushAgain) {
        pushAgain = false
        const again = await pushBatches(keepalive)
        if (!again) return
      }
      if (!Object.keys(readQueue()).length && !Object.keys(inflight).length)
        setStatus('ok', 'Синхронизировано')
    })
    if (pushAgain && !sessionEnded) {
      pushAgain = false
      await pushNow(keepalive)
    }
  }

  function push(keepalive = false) {
    if (flight && !keepalive) {
      pushAgain = true
      return
    }
    void (keepalive ? pushNow(true) : runExclusive(() => pushNow()))
  }

  function record(changes: FoldState) {
    foldReveal.clearPendingIfClosed(changes)
    if (sessionEnded || !pendingKey) return
    changes = validFoldChanges(changes)
    if (!Object.keys(changes).length) return
    state = { ...state, ...changes }
    pending = { ...pending, ...changes }
    unwritten = { ...unwritten, ...changes }
    writeCache(state)
    setStatus('saving', 'Сохраняю')
    void enqueueQueueWrite(() => {
      writePendingQueue(pendingKey, putPending(readQueue(), changes))
      for (const [name, value] of Object.entries(changes))
        if (unwritten[name] === value) delete unwritten[name]
    }).then(() => {
      syncPendingFromStorage()
      refreshTip()
    })
    clearTimeout(timer)
    timer = window.setTimeout(() => push(), 400)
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

  let initialPull = runExclusive(pull)

  document.addEventListener(SESSION_ENDED, () => {
    sessionEnded = true
    foldSession++
    foldReveal.reset()
    cacheKey = pendingKey = undefined
    remoteStateLoaded = false
    hasLocalLayout = layoutWaitElapsed = false
    clearTimeout(timer)
    clearTimeout(retry)
    flight = undefined
    queueWrite = Promise.resolve()
    pushAgain = false
    state = pending = unwritten = {}
    inflight = {}
    setStatus('offline', 'Требуется вход')
  })

  document.addEventListener(SESSION_STARTED, () => {
    sessionEnded = false
    initialPull = runExclusive(pull)
  })

  // Уходим со страницы (переход по меню, сворачивание приложения) — отправляем сразу, не дожидаясь паузы
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') push(true)
    else void runExclusive(pull)
  })
  window.addEventListener('pagehide', () => push(true))
  // Возврат «Назад» из кэша браузера: страница восстановлена как была, состояние надо обновить
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) void runExclusive(pull)
  })
  window.addEventListener('online', () => void runExclusive(pull))
  setInterval(() => {
    if (document.visibilityState === 'visible') void runExclusive(pull)
  }, 60000)
  // Другая вкладка этого браузера что-то свернула. Кэш обратно не пишем — иначе вкладки перекидываются записями
  window.addEventListener('storage', (e) => {
    if (sessionEnded) return
    if (pendingKey && e.key === pendingKey) {
      syncPendingFromStorage()
      state = { ...state, ...pending }
      applyFoldState(state)
      refreshTip()
      return
    }
    if (!cacheKey || e.key !== cacheKey || !e.newValue) return
    try {
      merge(JSON.parse(e.newValue), false)
    } catch {}
  })

  function retrySync() {
    if (sessionEnded || flight || statusEl.dataset.sync !== 'offline') return
    clearTimeout(timer)
    clearTimeout(retry)
    void runExclusive(async () => {
      await queueWrite
      syncPendingFromStorage()
      if (Object.keys(readQueue()).length && remoteStateLoaded) await pushNow()
      else await pull()
    })
  }

  retryBtn.addEventListener('click', retrySync)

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
