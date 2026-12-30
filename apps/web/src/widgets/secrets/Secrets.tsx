// Карточка секретов. Секреты шифруются в браузере (src/lib/vault.ts), сервер хранит только шифр (api/vault.go).
// Кнопки и пин рисуются в заголовке карточки (слот actions у Fold) через портал.
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import { createPortal } from 'react-dom'
import { showToast, type ToastHandle } from '../../lib/toast'
import * as V from '../../lib/vault'
import { readVault, type VaultEnvelope } from '../../lib/vault-cache'
import { deviceKey, isDeviceKey, setDeviceKey } from '../../lib/vault-device'
import {
  type Card,
  type VaultAppearance,
  verifySharedPin
} from '../../lib/vault-setup'
import * as Tree from '../../lib/vault-tree'
import SecretsBody from './SecretsBody'
import SecretsHead from './SecretsHead'
import { digitsWord, useInterval, useLatest, useShake } from './ui'
import { useVaultCardEvents } from './useVaultCardEvents'
import { useFoldedGroups } from './vault-fold-state'
import { buildNextSecretTree, stripVaultKeyLink } from './vault-mutations'
import { saveVaultRequest } from './vault-transport'
import {
  loadDialog,
  loadEditor,
  loadForms,
  viewLoaders,
  type VaultPanel,
  type VaultView
} from './vault-views'

// Секреты скрываются сами: через 5 минут без действий и через час после ввода пина в любом случае
const IDLE = 5 * 60_000
const MAX_OPEN = 60 * 60_000

export default function Secrets({
  fold,
  headEl,
  initialView,
  onCardStatus,
  onDisplayed,
  onDelete,
  appearance,
  onPreview,
  onEditAppearance,
  takeOpeningFocus,
  endpoint,
  pageId,
  deviceOnly,
  expected,
  pinSource,
  draft,
  saved,
  cancel
}: {
  fold: HTMLElement | null
  headEl: HTMLElement | null
  initialView: 'loading' | 'locked'
  onCardStatus: (status: 'locked' | 'open', empty: boolean) => void
  onDisplayed: (envelope: VaultEnvelope | null) => void
  onDelete: () => void
  appearance: VaultAppearance
  onPreview: (value: VaultAppearance) => void
  onEditAppearance: () => void
  endpoint: string
  pageId?: string | undefined
  deviceOnly: boolean
  expected: string | undefined
  draft: boolean
  pinSource: Card | undefined
  saved: (
    dk: string,
    separateKey?: boolean,
    separatePin?: boolean,
    appearance?: VaultAppearance
  ) => void
  cancel: () => void
  takeOpeningFocus: () => boolean
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<VaultView>(initialView)
  const requiredFingerprint = () =>
    blob.current ? V.blobDevice(blob.current) : expected
  const currentDevice = () => deviceKey(requiredFingerprint())
  const requestedVault = useRef(false)
  const preparingVault = useRef(false)
  const lockGeneration = useRef(0)
  const pendingEnvelope = useRef<Promise<VaultEnvelope> | undefined>(undefined)
  const [error, setError] = useState('')
  // Данные и версия для подтверждения удаления меняются вместе.
  const [snapshot, setSnapshot] = useState<{
    data: V.Vault
    envelope: VaultEnvelope
  } | null>(null)
  const data = snapshot?.data ?? null
  useLayoutEffect(() => {
    onDisplayed(snapshot?.envelope ?? null)
  }, [snapshot, onDisplayed])
  useLayoutEffect(() => () => onDisplayed(null), [onDisplayed])

  const [panel, setPanel] = useState<VaultPanel>(null)
  const [pin, setPin] = useState('')
  const enteredPin = useLatest(pin)
  const [pinMsg, setPinMsg] = useState('')
  const [pinLen, setPinLen] = useState<number | null>()
  const [pinBad, shakePin, calmPin] = useShake()
  const [unlocking, setUnlocking] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [geOpen, setGeOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const [folded, setFolded] = useFoldedGroups()

  // Изменяемое без перерисовки: сессия с ключом, версия шифра на сервере, таймеры
  const session = useRef<V.Session | null>(null)
  const lifecycle = useRef(new AbortController())
  const rev = useRef(0)
  const blob = useRef('')
  const openedAt = useRef(0)
  const [left, setLeft] = useState(MAX_OPEN / 60_000)
  const activeAt = useRef(0)
  const warned = useRef(false)
  const unlockingRef = useRef(false)
  const lastGroup = useRef<string | null>(null)
  const stickyToast = useRef<ToastHandle | null>(null)
  const viewRef = useLatest(view)
  const dataRef = useLatest(data)

  const pinInput = useRef<HTMLInputElement>(null)
  const openBtn = useRef<HTMLButtonElement>(null)
  const addBtn = useRef<HTMLButtonElement>(null)
  const [focusReq, setFocusReq] = useState(0)
  const [focusTarget, setFocusTarget] = useState<VaultView | undefined>(
    undefined
  )

  // Замок в заголовке карточки (VaultCard): открыт, когда секреты видны.
  // Закрытый (или ещё загружающийся) сейф — только заголовок с пином, тело не показывается
  useLayoutEffect(() => {
    onCardStatus(
      view === 'open' ? 'open' : 'locked',
      view === 'locked' &&
        !unlocking &&
        !(deviceOnly && fold?.dataset.open === 'true')
    )
  }, [onCardStatus, view, unlocking, deviceOnly, fold])

  // sticky — не убирать само (почему секреты скрылись, должно быть видно, когда вернёшься)
  // Последнее сообщение без ожидания перерисовки: окно секрета читает его сразу после неудачного сохранения
  const msgRef = useRef('')
  const dialogDirty = useRef(false)
  const setDialogDirty = useCallback((d: boolean) => {
    dialogDirty.current = d
  }, [])
  function say(text: string, bad = false, sticky = false) {
    msgRef.current = bad ? text : ''
    stickyToast.current?.dismiss()
    stickyToast.current = null
    if (!text) return
    const handle = showToast(text, {
      tone: bad ? 'error' : 'info',
      sticky
    })
    if (sticky) stickyToast.current = handle
  }

  // focus — только по явному действию пользователя: иначе на телефоне сама выскакивает клавиатура
  const showReq = useRef(0)
  function show(v: VaultView, focus = false) {
    const req = ++showReq.current
    const load = viewLoaders[v]
    if (!load) return apply(v, focus)
    // Не загрузилось (сайт обновился, пока вкладка была открыта) — покажет ошибку LoadFailed
    void load()
      .catch(() => {})
      .then(() => req === showReq.current && apply(v, focus))
  }
  function apply(v: VaultView, focus: boolean) {
    if (viewRef.current !== v) {
      viewRef.current = v
      setView(v)
      setPin('')
      setPinMsg('')
      setPanel(null)
    }
    setFocusTarget(focus ? v : undefined)
    if (focus) setFocusReq((n) => n + 1)
  }

  function focusView() {
    const v = viewRef.current
    if (v === 'locked') pinInput.current?.focus({ preventScroll: true })
    else if (v === 'open') addBtn.current?.focus({ preventScroll: true })
    else if (v !== 'setup')
      rootRef.current
        ?.querySelector<HTMLElement>('[data-show] :is(input, button)')
        ?.focus({ preventScroll: true })
  }
  const focusRequestedView = useEffectEvent(focusView)
  useEffect(() => {
    if (focusReq) focusRequestedView()
  }, [focusReq])

  const isOpen = () => fold?.dataset.open === 'true'
  const openFold = () =>
    !isOpen() &&
    fold?.querySelector<HTMLButtonElement>(':scope > .fold-head')?.click()

  function setLenFromBlob() {
    setPinLen(blob.current ? (V.blobPinLen(blob.current) ?? null) : null)
  }
  function pinFail(text: string) {
    setPinMsg(text)
    say(text, true)
    shakePin()
    setPin('')
    pinInput.current?.focus({ preventScroll: true })
  }
  function loadError(err: unknown) {
    setError(`Сейф недоступен: ${(err as Error).message}`)
    show('error')
  }

  async function readEnvelope() {
    const d = await readVault(
      endpoint,
      AbortSignal.any([lifecycle.current.signal, AbortSignal.timeout(10_000)]),
      true
    )
    lifecycle.current.signal.throwIfAborted()
    rev.current = d.rev
    blob.current = d.blob
    setLenFromBlob()
    return d
  }
  function fetchVault() {
    pendingEnvelope.current ??= readEnvelope().finally(() => {
      pendingEnvelope.current = undefined
    })
    return pendingEnvelope.current
  }
  async function idleView(): Promise<VaultView> {
    if (draft) return 'setup'
    const dk = requiredFingerprint()
    const device = currentDevice()
    if (dk && (!device || (await V.fingerprint(device)) !== dk)) return 'import'
    if (!blob.current) throw new Error('Карточка не найдена')
    return 'locked'
  }

  async function start() {
    if (session.current || preparingVault.current || unlockingRef.current)
      return
    if (deviceOnly && !draft) return unlock('')
    requestedVault.current = true
    preparingVault.current = true
    const generation = lockGeneration.current
    try {
      if (!draft) {
        const envelope = await fetchVault()
        const value = enteredPin.current
        // Если пин уже ввели во время чтения, используем только что полученный шифр.
        if (
          generation === lockGeneration.current &&
          viewRef.current === 'locked' &&
          envelope.blob &&
          /^\d+$/.test(value) &&
          V.blobPinLen(envelope.blob) === value.length
        )
          return await unlock(value, envelope)
      }
      const next = await idleView()
      if (
        !lifecycle.current.signal.aborted &&
        !session.current &&
        !unlockingRef.current
      )
        show(next, draft && (next === 'setup' || next === 'import'))
    } catch (e) {
      if (
        lifecycle.current.signal.aborted ||
        unlockingRef.current ||
        session.current ||
        blob.current
      )
        return
      loadError(e)
    } finally {
      preparingVault.current = false
    }
  }

  function lock(reason = '') {
    lockGeneration.current++
    session.current = null
    setSnapshot(null)
    setPin('')
    setPanel(null)
    setMenuOpen(false)
    setGeOpen(false)
    setNotice('')
    const reopen = deviceOnly && !draft && isOpen()
    if (viewRef.current === 'open' || viewRef.current === 'key')
      show(reopen ? 'loading' : 'locked')
    // Окно секрета закрылось вместе с сейфом — сказать, что несохранённое в нём пропало
    if (reason && panel?.kind === 'edit' && dialogDirty.current)
      reason += '. Несохранённое в окне секрета пропало'
    dialogDirty.current = false
    say(reason, false, true)
    if (reopen) void start()
  }

  async function save(
    next: V.Vault,
    settings?: URLSearchParams,
    signal = lifecycle.current.signal,
    nextAppearance?: VaultAppearance
  ): Promise<{ ok: boolean; fresh?: V.Vault }> {
    const s = session.current
    if (!s) return { ok: false }
    const result = await saveVaultRequest({
      endpoint,
      session: s,
      expectedRevision: rev.current,
      next,
      settings,
      signal,
      appearance: nextAppearance
    })
    if (result.status === 'aborted') return { ok: false }
    if (result.status === 'network') {
      say('Не сохранилось: нет связи с сервером', true)
      return { ok: false }
    }
    if (result.status === 'http') {
      say(`Не сохранилось: сервер ответил ${result.code}`, true)
      return { ok: false }
    }
    // Пока шёл запрос, сейф могли закрыть — расшифрованное обратно не возвращаем
    const stale = () => session.current !== s
    if (result.status === 'conflict') {
      const d = result.envelope
      if (stale()) return { ok: false }
      if (!blob.current) {
        session.current = null
        say(
          'Список карточек изменился. Обнови страницу и проверь ключ устройства.',
          true,
          true
        )
        return { ok: false }
      }
      const fresh = d.blob ? await V.reopen(d.blob, s) : null
      if (stale()) return { ok: false }
      if (!fresh) {
        lock(
          'Секреты поменяли на другом устройстве (там сменили пин или ключ) — открой заново'
        )
        return { ok: false }
      }
      lifecycle.current.signal.throwIfAborted()
      rev.current = d.rev
      blob.current = d.blob
      setSnapshot({ data: fresh, envelope: d })
      say(
        'Секреты поменялись на другом устройстве: показал свежие, повтори изменение',
        true
      )
      return { ok: false, fresh }
    }
    if (stale()) return { ok: false }
    rev.current = result.rev
    blob.current = result.blob
    setSnapshot({
      data: next,
      envelope: { rev: result.rev, blob: result.blob }
    })
    return { ok: true }
  }

  function opened() {
    // Окно секрета понадобится почти наверняка — загрузить заранее, чтобы «Добавить» открывалось сразу
    void loadDialog().catch(() => {})
    openedAt.current = activeAt.current = Date.now()
    setLeft(MAX_OPEN / 60_000)
    warned.current = false
    setNotice('')
  }

  const submitFullPin = useEffectEvent(unlock)
  useEffect(() => {
    if (view === 'locked' && pinLen === pin.length && /^\d+$/.test(pin))
      void submitFullPin(pin)
  }, [pin, pinLen, view])

  async function unlock(value: string, envelope?: VaultEnvelope) {
    if (unlockingRef.current) return
    if (!deviceOnly && !value) return pinInput.current?.focus()
    unlockingRef.current = true
    setUnlocking(true)
    const generation = lockGeneration.current
    const interrupted = () =>
      lifecycle.current.signal.aborted || generation !== lockGeneration.current
    try {
      envelope ??= await fetchVault()
      const v = await idleView()
      if (interrupted()) return
      if (v !== 'locked') {
        openFold()
        return show(v, true)
      }
      const pl = V.blobPinLen(blob.current)
      if (pl && /^\d+$/.test(value) && value.length !== pl)
        return pinFail(`Неверный пин: в нём ${pl} ${digitsWord(pl)}`)
      const key = currentDevice()!
      const r = deviceOnly
        ? await V.openDevice(envelope.blob, key)
        : await V.open(envelope.blob, value, key)
      if (interrupted() || (deviceOnly && !isOpen())) return
      session.current = r.session
      setSnapshot({ data: r.data, envelope })
      opened()
      say('')
      const opener = document.activeElement
      const openedByUser =
        !!opener && opener !== document.body && !!fold?.contains(opener)
      show('open', !deviceOnly || openedByUser)
      openFold()
      // Сейф открыт — заранее подтянуть формы и редактор, чтобы они открывались без задержки
      loadForms().catch(() => {})
      loadEditor().catch(() => {})
      setPinLen(r.session.pl ?? null)
    } catch (err) {
      if (interrupted()) return
      if (err instanceof V.WrongPin) pinFail('Неверный пин')
      else if (deviceOnly) loadError(err)
      else {
        openFold()
        say(`Не получилось: ${(err as Error).message}`, true)
      }
    } finally {
      unlockingRef.current = false
      setUnlocking(false)
      if (
        generation !== lockGeneration.current &&
        !lifecycle.current.signal.aborted &&
        deviceOnly &&
        isOpen()
      )
        void start()
    }
  }

  async function create(
    p: string,
    separateKey: boolean,
    separatePin: boolean,
    nextAppearance: VaultAppearance
  ) {
    try {
      const settings = new URLSearchParams()
      if (pageId) settings.set('pageId', pageId)
      if (separateKey) settings.set('separateKey', '1')
      if (separatePin) settings.set('separatePin', '1')
      else if (!deviceOnly) {
        const sourceRev = pinSource
          ? await verifySharedPin(pinSource, p, lifecycle.current.signal)
          : 0
        if (pinSource) settings.set('pinSource', pinSource.id)
        settings.set('pinRev', String(sourceRev))
      }
      const device =
        !separateKey && expected ? currentDevice() : V.newDeviceKey()
      if (!device) return say('Сначала импортируй общий ключ устройства.', true)
      const created = deviceOnly
        ? await V.deviceSession(device)
        : await V.newSession(p, device)
      lifecycle.current.signal.throwIfAborted()
      if (draft && !separateKey && expected && created.dk !== expected)
        return say('Ключ устройства изменился. Обнови страницу.', true)
      await setDeviceKey(device, created.dk)
      lifecycle.current.signal.throwIfAborted()
      session.current = created
      if (
        (
          await save(
            { items: [] },
            settings,
            lifecycle.current.signal,
            nextAppearance
          )
        ).ok
      ) {
        opened()
        setLenFromBlob()
        saved(created.dk, separateKey, separatePin, nextAppearance)
        if (expected === created.dk) {
          say('Сейф создан')
          show('open', true)
        } else {
          say('Сейф создан. Сохрани ключ устройства')
          show('key', true)
        }
      } else session.current = null
    } catch (err) {
      session.current = null
      if (err instanceof V.WrongPin) return say('Неверный пин', true)
      say(`Не получилось: ${(err as Error).message}`, true)
    }
  }

  async function importKey(raw: string, expectedKey = requiredFingerprint()) {
    const k = stripVaultKeyLink(raw)
    if (!isDeviceKey(k)) return say('Это не похоже на ключ устройства', true)
    const dk = await V.fingerprint(k)
    if (dk !== expectedKey) return say('Это ключ другого сейфа', true)
    if (lifecycle.current.signal.aborted) return
    try {
      await setDeviceKey(k, dk)
    } catch {
      return say('Не удалось сохранить ключ устройства', true)
    }
    say('Ключ сохранён на этом устройстве')
    window.dispatchEvent(new CustomEvent('universe:vault-key', { detail: dk }))
  }

  async function repin(p: string) {
    const d = dataRef.current
    if (!d || !session.current) return false
    const old = session.current
    const replacement = await V.newSession(p, currentDevice()!)
    if (lifecycle.current.signal.aborted) return false
    session.current = replacement
    if ((await save(d, new URLSearchParams({ separatePin: '1' }))).ok) {
      saved(replacement.dk, undefined, true)
      setLenFromBlob()
      say('Пин сменён')
      setPanel(null)
      return true
    }
    if (session.current) session.current = old
    return false
  }

  function reveal(items: V.Node[], id: string) {
    const anc = Tree.ancestors(items, id).map((g) => g.id)
    if (anc.some((a) => folded.has(a)))
      setFolded(new Set([...folded].filter((x) => !anc.includes(x))))
  }

  async function saveSecret(
    editing: V.Secret | null,
    name: string,
    value: string,
    fields: V.Field[],
    groupId: string | null,
    phone: boolean
  ) {
    const d = dataRef.current
    if (!d) return false
    const { next, id } = buildNextSecretTree(
      d,
      editing,
      name,
      value,
      fields,
      groupId,
      phone
    )
    lastGroup.current = groupId
    reveal(next.items, id)
    if (!(await save(next)).ok) return false
    say('Запись сохранена')
    setPanel(null)
    // Окно возвращает фокус на кнопку, с которой открылось; если строку пересоздали (сменилась группа) — на её «Изменить»
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body)
        return
      document
        .querySelector<HTMLElement>(`[data-secret="${id}"] [data-act="edit"]`)
        ?.focus()
    }, 50)
    return true
  }

  async function deleteSecret(it: V.Secret, signal: AbortSignal) {
    signal.throwIfAborted()
    const d = dataRef.current
    if (!d) throw new Error('Сейф заблокирован. Открой его заново.')
    const next = structuredClone(d)
    if (!Tree.detach(next.items, it.id)) throw new Error('Запись уже удалена.')
    if (!(await save(next, undefined, signal)).ok)
      throw new Error(msgRef.current || 'Не удалось удалить запись.')
    say('Запись удалена')
    requestAnimationFrame(() => addBtn.current?.focus())
  }

  async function copy(text: string, ok: string) {
    const generation = lockGeneration.current
    const interrupted = () =>
      lifecycle.current.signal.aborted ||
      generation !== lockGeneration.current ||
      !isOpen()
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      if (!interrupted()) say('Не получилось скопировать', true)
      return false
    }
    if (interrupted()) return false
    say(ok)
    return true
  }

  // ---- Автоскрытие ----
  function checkExpiry() {
    if (deviceOnly || !session.current) return
    const now = Date.now()
    setLeft(
      Math.max(1, Math.ceil((openedAt.current + MAX_OPEN - now) / 60_000))
    )
    if (now - openedAt.current >= MAX_OPEN) lock('Прошёл час — секреты скрыты')
    else if (now - activeAt.current >= IDLE)
      lock('Секреты скрыты: 5 минут без действий')
    else if (!warned.current && openedAt.current + MAX_OPEN - now <= 60_000) {
      // Час не продлевается — предупредить заранее, чтобы успеть сохранить
      warned.current = true
      const text = 'Через минуту секреты скроются. Сохрани изменения'
      say(text, true, true)
      setNotice(text)
    }
  }
  useInterval(checkExpiry, 5_000)

  const live = useLatest({
    checkExpiry,
    lock,
    start,
    requiredFingerprint,
    focusView,
    isOpen
  })

  useLayoutEffect(() => {
    if (view === 'loading' || !headEl) return
    if (fold?.dataset.open !== 'true') return
    if (
      takeOpeningFocus() ||
      fold.querySelector(':scope > .fold-head') === document.activeElement
    )
      live.current.focusView()
  }, [fold, headEl, live, takeOpeningFocus, view])

  // Синхронный фокус при раскрытии нужен для клавиатуры iPhone.
  useLayoutEffect(() => {
    const head = fold?.querySelector(':scope > .fold-head')
    if (!head) return
    const click = (event: Event) => {
      if (event.isTrusted && live.current.isOpen()) live.current.focusView()
    }
    head.addEventListener('click', click)
    return () => head.removeEventListener('click', click)
  }, [fold, live])

  useVaultCardEvents({ fold, live, activeAt, session, unlockingRef, viewRef })

  useEffect(() => {
    if (fold && live.current.isOpen()) void live.current.start()
  }, [fold, live])

  useEffect(() => {
    const controller = lifecycle.current
    return () => {
      controller.abort()
      stickyToast.current?.dismiss()
      stickyToast.current = null
      session.current = null
      blob.current = ''
    }
  }, [])

  const displayedBlob = snapshot?.envelope.blob
  const displayedDevice =
    view === 'key'
      ? (deviceKey(displayedBlob ? V.blobDevice(displayedBlob) : expected) ??
        '')
      : ''

  return (
    <div ref={rootRef} className='vs vault' data-view={view}>
      {headEl &&
        createPortal(
          <SecretsHead
            draft={draft}
            appearance={appearance}
            view={view}
            deviceOnly={deviceOnly}
            left={left}
            menuOpen={menuOpen}
            setMenuOpen={setMenuOpen}
            pin={pin}
            setPin={setPin}
            pinLen={pinLen}
            pinMsg={pinMsg}
            setPinMsg={setPinMsg}
            pinBad={pinBad}
            calmPin={calmPin}
            pinMessageId={'vault-pin-msg-' + fold?.dataset.fold}
            unlocking={unlocking}
            pinInput={pinInput}
            openBtn={openBtn}
            addBtn={addBtn}
            onEditAppearance={onEditAppearance}
            onShowKey={() => show('key')}
            onRepin={() => setPanel({ kind: 'repin' })}
            onDelete={onDelete}
            onUnlock={(v) => void unlock(v)}
            onPinFocus={() => {
              if (!requestedVault.current) void start()
            }}
            onAdd={() =>
              data &&
              setPanel({ kind: 'edit', secret: null, group: lastGroup.current })
            }
            onOpenGroups={() => setGeOpen(true)}
            onLock={() => {
              lock()
              setTimeout(() => openBtn.current?.focus({ preventScroll: true }))
            }}
          />,
          headEl
        )}

      <SecretsBody
        fold={fold}
        view={view}
        unlocking={unlocking}
        error={error}
        draft={draft}
        appearance={appearance}
        onPreview={onPreview}
        expected={expected}
        pinSource={pinSource}
        deviceOnly={deviceOnly}
        focusTarget={focusTarget}
        cancel={cancel}
        say={say}
        onRetry={() => void start()}
        onCreate={create}
        onImport={(k, dk) => void importKey(k, dk)}
        data={data}
        panel={panel}
        setPanel={setPanel}
        notice={notice}
        lastError={() => msgRef.current}
        setDialogDirty={setDialogDirty}
        onSaveSecret={saveSecret}
        onRepin={repin}
        onDeleteSecret={deleteSecret}
        folded={folded}
        onFold={(id, closed) =>
          setFolded(
            new Set(
              closed ? [...folded, id] : [...folded].filter((x) => x !== id)
            )
          )
        }
        onCopy={copy}
        device={displayedDevice}
        onCopyKey={() => void copy(currentDevice() ?? '', 'Ключ скопирован')}
        onKeyDone={() => {
          if (session.current) show('open', true)
          else void start()
        }}
        geOpen={geOpen}
        onSaveGroups={async (items) => {
          const r = await save({ items })
          if (r.ok) say('Группы сохранены')
          return {
            ok: r.ok,
            ...(r.fresh ? { fresh: r.fresh.items } : {})
          }
        }}
        onCloseGroups={() => setGeOpen(false)}
      />
    </div>
  )
}
