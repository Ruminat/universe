import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent
} from 'react'
import {
  formatFlashcardImportNotice,
  type FlashcardImportResult
} from '../lib/flashcard-import'
import {
  readStudyMode,
  saveStudyMode,
  type StudyMode
} from '../lib/flashcard-storage'
import { showToast } from '../lib/toast'
import type { Review } from '../lib/flashcard-review-api'
import { flashcardReviews, reviewLimit } from '../lib/flashcard-reviews'
import {
  isNew,
  newBatch,
  readFlashcardStudy,
  scheduledStudy,
  today,
  withoutCard,
  type FlashcardStudy,
  type Rating,
  type ReviewCard
} from './FlashcardStudy'
import { listenFlashcardStudyKeys } from './FlashcardStudyKeys'
import { dismissStudyCard } from './FlashcardStudyExit'
import type { Answer } from './FlashcardAnswers'
import { showRememberedMark } from './FlashcardRememberedMark'

function catalogDeckFromURL() {
  return new URLSearchParams(location.search).get('deck')
}

function catalogOriginFromHistory(fallback: string | null) {
  const origin: unknown = history.state?.flashcardCatalogOrigin
  return typeof origin === 'string' ? origin : fallback
}

type Intent = Review & { rating: Rating; revealed: boolean }
type Undo = Review & { rating: 'undo' }

type Action =
  | { type: 'save'; intent: Intent }
  | { type: 'undo'; intent: Undo }
  | { type: 'load'; deck: string | undefined; mode?: StudyMode }
  | { type: 'restore' }

type LastReview = { intent: Intent; before: ReturnType<typeof scheduledStudy> }
type Round = { id: string; size: number; tracked: boolean }

function beginRound(
  study: FlashcardStudy,
  practice: boolean,
  newLimit: number
): Round | undefined {
  const size =
    study.items.length - (practice ? 0 : Math.max(0, study.newCount - newLimit))
  return size > 0
    ? {
        id: crypto.randomUUID(),
        size,
        tracked: study.activity?.started === true
      }
    : undefined
}

function reconcileDeleted(previous: LastReview | undefined, card: ReviewCard) {
  if (!previous || previous.intent.id === card.id) return undefined
  return { ...previous, before: withoutCard(previous.before, card) }
}

export function useFlashcardStudySession(initial: FlashcardStudy) {
  const [reviews] = useState(flashcardReviews)
  const sync = useSyncExternalStore(reviews.subscribe, reviews.snapshot)
  const wasPending = useRef(sync.pending > 0)
  const conflicts = useRef(0)
  const accepted = useRef<ReviewCard | undefined>(undefined)
  // A touch can produce a click on the next card if a shortcut advanced it
  // before pointerup. Keyboard and assistive clicks have no pointer press.
  const pressedCard = useRef<ReviewCard | undefined>(undefined)
  const full = sync.pending >= reviewLimit
  const [deck, setDeck] = useState<string>()
  const [preference, setPreference] = useState(readStudyMode)
  const [mode, setMode] = useState<StudyMode>('plan')
  const practice = mode === 'practice'
  const [newRemaining, setNewRemaining] = useState(newBatch)
  const [round, setRound] = useState<Round>()
  const [catalogDeck, setCatalogDeck] = useState(catalogDeckFromURL)
  const catalogOrigin = useRef(catalogOriginFromHistory(catalogDeck))
  const catalogDeletes = useRef(new Set<Promise<Response>>())
  const decksHeading = useRef<HTMLHeadingElement>(null)
  const returningDeck = useRef<string | undefined>(undefined)
  const heading = useRef<HTMLHeadingElement>(null)
  const completion = useRef<HTMLHeadingElement>(null)
  const finishButton = useRef<HTMLButtonElement>(null)
  const section = useRef<HTMLElement>(null)
  const revealButton = useRef<HTMLButtonElement>(null)
  const [focusRequest, setFocusRequest] = useState<{
    signal: AbortSignal | undefined
    restoreFrom: Element | undefined
  }>()
  const handledFocusRequest = useRef<typeof focusRequest>(undefined)
  const [data, setData] = useState(() => scheduledStudy(initial))
  const [last, setLast] = useState<LastReview>()
  const [restoring, setRestoring] = useState<{
    card: ReviewCard
    revision: number
    key: string
    practice: boolean
  }>()
  const [answers, setAnswers] = useState<Answer[]>([])
  const [finishSchedule, setFinishSchedule] = useState<{
    answers: Answer[]
    now: string
    nextDueAt: string | undefined
    hasDue: boolean
  }>()
  const [revealed, setRevealed] = useState(false)
  const [hintShown, setHintShown] = useState(false)
  const [deleting, setDeleting] = useState<ReviewCard>()
  const [importing, setImporting] = useState(false)
  const [action, setAction] = useState<Action & { error?: string }>()
  const error = action?.error ?? ''
  const busy = !!action && !error
  const pending =
    action?.type === 'save' || action?.type === 'undo' ? action.intent : null
  const request = useRef<AbortController | null>(null)
  const background = useRef<AbortController | null>(null)
  const skipped = practice ? 0 : Math.max(0, data.newCount - newRemaining)
  const remaining = Math.max(0, data.items.length - skipped)
  const first = data.items[0]
  const card =
    deck === undefined || (!newRemaining && first && isNew(first))
      ? undefined
      : first
  const ratingDisabled = busy || !!pending || full || !!restoring
  const deleteDisabled = practice || busy || !!pending || !!restoring

  useEffect(() => {
    reviews.start()
    return () => request.current?.abort()
  }, [reviews])

  useEffect(() => {
    if (deck !== undefined || returningDeck.current === undefined) return
    const currentFocus = document.activeElement
    if (
      currentFocus === document.body ||
      currentFocus === decksHeading.current
    ) {
      if (busy) decksHeading.current?.focus()
      else {
        const buttons =
          section.current?.querySelectorAll<HTMLButtonElement>('[data-deck]')
        const previous = Array.from(buttons ?? []).find(
          (button) => button.dataset.deck === returningDeck.current
        )
        const target = previous ?? buttons?.[0] ?? decksHeading.current
        target?.focus()
      }
    }
    if (!busy) returningDeck.current = undefined
  }, [busy, deck])

  // An async action can commit the card before enabling its controls.
  useLayoutEffect(() => {
    if (
      !focusRequest ||
      focusRequest === handledFocusRequest.current ||
      focusRequest.signal?.aborted ||
      (busy && revealButton.current)
    )
      return
    handledFocusRequest.current = focusRequest
    const { restoreFrom } = focusRequest
    if (
      restoreFrom &&
      document.activeElement !== restoreFrom &&
      (restoreFrom.isConnected || document.activeElement !== document.body)
    )
      return
    const target =
      revealButton.current ??
      finishButton.current ??
      completion.current ??
      heading.current
    target?.focus({ preventScroll: target === revealButton.current })
  }, [busy, focusRequest])

  function flip() {
    setRevealed((shown) => !shown)
  }

  async function run(
    target: Action,
    operation: (signal: AbortSignal) => Promise<void>,
    message: string
  ) {
    if (request.current) return
    background.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setAction(target)
    try {
      await operation(controller.signal)
      controller.signal.throwIfAborted()
      setAction(undefined)
    } catch {
      if (!controller.signal.aborted) setAction({ ...target, error: message })
    } finally {
      if (request.current === controller) request.current = null
    }
  }

  function chooseMode(next: StudyMode) {
    setPreference(next)
    saveStudyMode(next)
  }

  async function refresh(
    signal: AbortSignal,
    selected?: string,
    nextMode: StudyMode = 'plan'
  ) {
    const result = await readFlashcardStudy(signal, selected, {
      practice: nextMode === 'practice'
    })
    signal.throwIfAborted()
    setMode(nextMode)
    const newLimit =
      nextMode === 'review' ? 0 : selected === today ? newBatch : Infinity
    setNewRemaining(newLimit)
    setRound(
      selected === undefined
        ? undefined
        : beginRound(result, nextMode === 'practice', newLimit)
    )
    setAnswers([])
    setLast(undefined)
    setRestoring(undefined)
    setData(scheduledStudy(result))
    setDeck(selected)
    setRevealed(false)
    setHintShown(false)
  }

  function focusCard(signal?: AbortSignal, restoreFrom?: Element) {
    setFocusRequest({ signal, restoreFrom })
  }

  function confirmDelete() {
    if (!card || deleteDisabled || request.current) return
    background.current?.abort()
    setDeleting(card)
  }

  function pressCard() {
    pressedCard.current = card
  }

  function captureRatingClick(event: MouseEvent<HTMLFieldSetElement>) {
    if (event.detail && pressedCard.current !== card) {
      event.stopPropagation()
      focusCard()
    }
  }

  function continueNew() {
    setMode('plan')
    setNewRemaining(newBatch)
    setRound(beginRound(data, false, newBatch))
    setLast(undefined)
    setHintShown(false)
    focusCard()
  }

  function trackDelete(deletion: Promise<Response>) {
    catalogDeletes.current.add(deletion)
  }

  function consumeNewSlot(card: ReviewCard) {
    if (isNew(card)) setNewRemaining((count) => count - 1)
  }

  function deleted(removed: ReviewCard) {
    const next = withoutCard(data, removed)
    setData(next)
    consumeNewSlot(removed)
    setLast((previous) => reconcileDeleted(previous, removed))
    setDeleting(undefined)
    setRevealed(false)
    setHintShown(false)
    setAction(undefined)
    showToast('Карточка удалена')
    focusCard()
  }

  function imported(result: FlashcardImportResult) {
    setImporting(false)
    showToast(formatFlashcardImportNotice(result))
    if (result.created > 0) {
      void run(
        { type: 'load', deck: undefined },
        async (signal) => {
          await refresh(signal, undefined)
        },
        'Карточки добавлены, но не удалось обновить список колод.'
      )
    }
  }

  function cancelLoad() {
    if (action?.type !== 'load' && action?.type !== 'restore') return
    request.current?.abort()
    request.current = null
  }

  function select(selected?: string, nextMode: StudyMode = 'plan') {
    // Leaving is possible while the queue is being checked.
    if (selected === undefined) cancelLoad()
    if (request.current || (pending && selected !== undefined)) return
    const leaving = selected === undefined
    if (leaving) {
      setLast(undefined)
      setRestoring(undefined)
      returningDeck.current = deck
      setDeck(undefined)
      setRevealed(false)
      setHintShown(false)
    }
    void run(
      { type: 'load', deck: selected, mode: nextMode },
      async (signal) => {
        // Browser Back can close the catalog before DELETE commits. Read
        // fresh counts even if the response eventually fails or times out.
        if (leaving && catalogDeletes.current.size) {
          const deletions = [...catalogDeletes.current]
          await Promise.allSettled(deletions)
          signal.throwIfAborted()
          for (const deletion of deletions)
            catalogDeletes.current.delete(deletion)
        }
        await refresh(signal, selected, nextMode)
        if (!leaving) focusCard(signal)
      },
      'Не удалось обновить список карточек.'
    )
  }

  function advance(intent: Intent) {
    if (!card) return
    dismissStudyCard(section.current, intent.rating)
    if (intent.rating === 'remember') showRememberedMark(section.current)
    if ('vibrate' in navigator) navigator.vibrate(10)
    background.current?.abort()
    accepted.current = card
    setLast({ intent, before: data })
    const usedNew = isNew(card)
    consumeNewSlot(card)
    setAnswers((current) => [
      ...current,
      { id: intent.id, rating: intent.rating }
    ])
    setRevealed(false)
    setHintShown(false)
    setData((current) => ({
      ...current,
      items: current.items.slice(1),
      newCount: Math.max(0, current.newCount - Number(usedNew)),
      due: practice ? current.due : Math.max(0, current.due - 1)
    }))
    focusCard()
  }

  function discardFromQueue(removed: ReviewCard) {
    const discard = (snapshot: LastReview['before']) => ({
      ...snapshot,
      items: snapshot.items.filter((item) => item.id !== removed.id),
      due: practice ? snapshot.due : Math.max(0, snapshot.due - 1),
      newCount: Math.max(0, snapshot.newCount - Number(isNew(removed)))
    })
    setData(discard)
    consumeNewSlot(removed)
    setLast((previous) =>
      previous ? { ...previous, before: discard(previous.before) } : undefined
    )
    setRevealed(false)
    setHintShown(false)
  }

  function submit(intent: Intent) {
    if (!card) return
    if (action?.type !== 'save' && reviews.enqueue(intent)) {
      setAction(undefined)
      advance(intent)
      return
    }
    // Private mode and storage quotas can prevent durable acceptance.
    // Keep this card on screen until a direct save succeeds.
    void run(
      { type: 'save', intent },
      async (signal) => {
        const saved = await reviews.sendDirect(intent)
        signal.throwIfAborted()
        if (saved) advance(intent)
        else {
          showToast('Карточка изменилась на другом устройстве и пропущена.')
          discardFromQueue(card)
          focusCard(signal)
        }
      },
      'Не удалось подтвердить сохранение ответа. Не закрывайте страницу до повтора.'
    )
  }

  function undo(intent?: Undo) {
    if (!last || pending?.rating === 'again' || pending?.rating === 'remember')
      return
    const previous = last.before.items[0]
    if (!previous) return
    // A page load started after the last rating must not replace the
    // restored card. The independent outbox keeps sending any pending POST.
    cancelLoad()
    const restoreAnswer = () => {
      accepted.current = undefined
      setLast(undefined)
      setAnswers((current) => current.slice(0, -1))
      if (isNew(previous)) setNewRemaining((count) => count + 1)
      setData(last.before)
      setRevealed(last.intent.revealed)
      setHintShown(false)
    }
    const recordedPractice = last.intent.mode === 'practice'
    if (practice && !recordedPractice) {
      setAction(undefined)
      restoreAnswer()
      focusCard()
      return
    }
    const operation: Undo = intent ?? {
      id: previous.id,
      revision: previous.revision + Number(!recordedPractice),
      rating: 'undo',
      key: crypto.randomUUID(),
      reviewKey: last.intent.key,
      ...(recordedPractice
        ? { mode: 'practice' as const }
        : last.intent.round
          ? { activityUndo: true as const }
          : {})
    }
    void run(
      { type: 'undo', intent: operation },
      async (signal) => {
        const local = await reviews.cancelUnsent(operation.reviewKey)
        const queued = !local && reviews.enqueue(operation)
        if (!local && !queued) {
          const result = await reviews.sendDirectResult(operation)
          signal.throwIfAborted()
          if (result === 'undone-deleted') {
            setLast(undefined)
            setAnswers((current) => current.slice(0, -1))
            showToast('Ответ отменён. Карточка уже удалена.')
            focusCard(signal)
            return
          }
          if (result !== 'saved') {
            setLast(undefined)
            showToast('Оценка изменилась на другом устройстве.')
            return
          }
        }
        signal.throwIfAborted()
        restoreAnswer()
        if (!local && !recordedPractice)
          setRestoring({
            card: previous,
            revision: operation.revision + 1,
            key: operation.key,
            practice: false
          })
        else if (queued)
          setRestoring({
            card: previous,
            revision: operation.revision,
            key: operation.key,
            practice: true
          })
        focusCard(signal)
      },
      'Не удалось подтвердить отмену оценки. Повторите попытку.'
    )
  }

  function confirmUndo() {
    if (!restoring || deck === undefined) return
    const { card: previous, revision, key } = restoring
    if (sync.deletedUndoKeys?.includes(key)) {
      setRestoring(undefined)
      discardFromQueue(previous)
      showToast('Ответ отменён. Карточка уже удалена.')
      focusCard()
      return
    }
    if (restoring.practice) {
      setRestoring(undefined)
      if (!sync.savedUndoKeys?.includes(key)) {
        discardFromQueue(previous)
        showToast(
          sync.failedUndoKeys?.includes(key)
            ? 'Не удалось отменить тренировочный ответ.'
            : 'Не удалось подтвердить отмену тренировочного ответа.'
        )
        focusCard()
      }
      return
    }
    const revealFocused = revealButton.current === document.activeElement
    void run(
      { type: 'restore' },
      async (signal) => {
        // Only reconcile the explicitly restored card. The rest of the
        // session belongs to the snapshot taken when the deck was opened.
        const result = await readFlashcardStudy(signal, deck, {
          only: previous.id
        })
        signal.throwIfAborted()
        const restored = result.items.find(
          (item) => item.id === previous.id && item.revision === revision
        )
        setRestoring(undefined)
        if (restored) {
          setData((current) => ({
            ...current,
            items: [restored, ...current.items.slice(1)]
          }))
        } else {
          discardFromQueue(previous)
          showToast('Карточка изменилась на другом устройстве и пропущена.')
        }
        if (revealFocused) focusCard(signal, document.body)
      },
      'Не удалось подтвердить отмену оценки. Обновите очередь.'
    )
  }

  const afterSync = useEffectEvent(() => {
    if (conflicts.current !== sync.conflicts) {
      conflicts.current = sync.conflicts
      showToast('Некоторые оценки уже изменились на другом устройстве.')
    }
    if (restoring) confirmUndo()
    else if (deck === undefined) {
      void run(
        { type: 'load', deck: undefined },
        refresh,
        'Не удалось обновить список колод.'
      )
    }
  })

  useEffect(() => {
    if (sync.pending) wasPending.current = true
    else if (!action && !deleting && (restoring || wasPending.current)) {
      wasPending.current = false
      afterSync()
    }
  }, [sync.pending, restoring, action, deleting])

  function showHint() {
    if (!card?.hint || revealed) return
    setHintShown(true)
  }

  function toggleHint() {
    if (!card?.hint || revealed) return
    setHintShown((shown) => !shown)
  }

  function rate(rating: Rating) {
    if (!card || card === accepted.current || request.current || ratingDisabled)
      return
    const intent: Intent = {
      id: card.id,
      revision: card.revision,
      rating,
      revealed,
      key: crypto.randomUUID(),
      ...(round?.tracked && {
        answeredAt: new Date().toISOString(),
        round: round.id,
        ...(remaining === 1 && { roundSize: round.size }),
        ...(practice && { mode: 'practice' as const })
      })
    }
    if (practice && !round?.tracked) advance(intent)
    else submit(intent)
  }

  useEffect(() =>
    listenFlashcardStudyKeys({
      card,
      section,
      busy,
      pending,
      canUndo: !!last && !pending,
      revealed,
      confirmDelete,
      flip,
      focusCard,
      rate,
      undo: () => undo(),
      showHint
    })
  )

  const checkDue = useEffectEvent(async (signal: AbortSignal) => {
    if (request.current || action) return
    try {
      await refresh(signal)
    } catch {
      if (!signal.aborted)
        setAction({ type: 'load', deck, error: 'Не удалось обновить очередь.' })
    }
  })

  useEffect(() => {
    if (
      action ||
      deleting ||
      sync.pending ||
      deck !== undefined ||
      !Number.isFinite(data.refreshAt)
    )
      return
    const controller = new AbortController()
    background.current = controller
    let timer: number
    function schedule() {
      const delay = data.refreshAt - Date.now() + 250
      if (delay <= 0) void checkDue(controller.signal)
      else timer = window.setTimeout(schedule, Math.min(delay, 2_147_483_647))
    }
    schedule()
    return () => {
      window.clearTimeout(timer)
      controller.abort()
      background.current = null
    }
  }, [action, data, deck, deleting, sync.pending])

  function retry() {
    if (action?.type === 'save') submit(action.intent)
    else if (action?.type === 'undo') undo(action.intent)
    else if (action?.type === 'restore') confirmUndo()
    else if (action?.type === 'load') select(action.deck, action.mode)
  }

  function updateCatalog(nextDeck: string | null) {
    setCatalogDeck(nextDeck)
    if (nextDeck !== null) {
      catalogOrigin.current = catalogOriginFromHistory(nextDeck)
      // Forward can reopen a catalog entry while a study session is active
      // or still loading. Its shortcuts and dialogs belong to the study view.
      setDeleting(undefined)
      setImporting(false)
      if (action?.type === 'load' && action.deck !== undefined) {
        cancelLoad()
        setAction(undefined)
      }
      return
    }
    if (catalogDeck === null) return
    const origin = catalogOrigin.current
    const deletedFromCatalog = catalogDeletes.current.size > 0
    if (!pending && (deletedFromCatalog || deck !== undefined)) {
      cancelLoad()
      select()
      returningDeck.current = undefined
    }
    requestAnimationFrame(() => {
      if (deletedFromCatalog) {
        decksHeading.current?.focus()
        return
      }
      const links = section.current?.querySelectorAll<HTMLAnchorElement>(
        '[data-catalog-deck]'
      )
      const entry = Array.from(links ?? []).find(
        (link) => link.dataset.catalogDeck === origin
      )
      const target = entry ?? decksHeading.current
      target?.focus()
    })
  }

  const onCatalogHistory = useEffectEvent(() => {
    if (/^\/flashcards\/?$/.test(location.pathname))
      updateCatalog(catalogDeckFromURL())
  })

  useEffect(() => {
    const onPopState = () => onCatalogHistory()
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const complete = !card && remaining === 0 && !action && !sync.pending

  useEffect(() => {
    if (practice || !complete || deck === undefined || !answers.length) return
    const controller = new AbortController()
    // Read the server schedule after synchronization without changing the
    // completed queue. Offline answers are scheduled when the server saves them.
    void readFlashcardStudy(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        const summary =
          deck === today
            ? result
            : result.decks.find((item) => item.deck === deck)
        if (!summary) return
        const hasDue = summary.due > summary.newCount
        setFinishSchedule({
          answers,
          now: result.now,
          nextDueAt: hasDue ? undefined : summary.nextDueAt,
          hasDue
        })
      })
      .catch(() => {})
    return () => controller.abort()
  }, [answers, complete, deck, practice])

  return {
    preference,
    chooseMode,
    mode,
    reviews,
    sync,
    full,
    deck,
    catalogDeck,
    setCatalogDeck,
    decksHeading,
    heading,
    completion,
    finishButton,
    section,
    revealButton,
    data,
    last,
    answers,
    studyRoundId: round?.id,
    roundId: round?.tracked ? round.id : undefined,
    revealed,
    hintShown,
    toggleHint,
    deleting,
    setDeleting,
    importing,
    setImporting,
    imported,
    action,
    error,
    busy,
    pending,
    skipped,
    remaining,
    card,
    ratingDisabled,
    deleteDisabled,
    complete,
    finishSchedule:
      finishSchedule?.answers === answers ? finishSchedule : undefined,
    flip,
    confirmDelete,
    deleted,
    select,
    undo,
    rate,
    retry,
    updateCatalog,
    pressCard,
    captureRatingClick,
    continueNew,
    trackDelete
  }
}
