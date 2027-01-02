import { PrivateAPIError, privateSession, SESSION_ENDED } from './private-api'
import {
  isActivityReview,
  postReviewResults,
  reviewPayload,
  type Review,
  type ReviewResult
} from './flashcard-review-api'
import { flashcardUndoReceiptPrefix, reviewScope } from './flashcard-storage'

type AnswerClock = { context: string; at: number }
type SavedReview = Review & {
  created: number
  sent?: boolean
  clock?: AnswerClock | undefined
  clockUncertain?: true
}
type SyncState = {
  pending: number
  issue: '' | 'offline' | 'retry' | 'blocked'
  conflicts: number
  pendingAnswerTimes?: readonly string[]
  deletedUndoKeys?: string[]
  failedUndoKeys?: string[]
  savedUndoKeys?: string[]
}

const reviewSpacingMs = 1_000
export const reviewLimit = 24
const undoReceiptLifetimeMs = 10 * 60_000
const undoReceiptLimit = 2 * reviewLimit

function parseUndoReceipt(raw: string | null, key: string) {
  if (!raw?.startsWith(flashcardUndoReceiptPrefix)) return undefined
  const [result, timestamp] = raw
    .slice(flashcardUndoReceiptPrefix.length)
    .split(':')
  const recordedAt = Number(timestamp)
  if (!Number.isSafeInteger(recordedAt) || recordedAt < 0) return undefined
  if (result === 'saved' || result === 'undone-deleted' || result === 'failed')
    return { key, result, recordedAt, raw }
  return undefined
}

function wait(delay: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, delay))
}

// Never persist a prompt, answer, deck name or session credential.
function parseReview(raw: string | null, key: string) {
  if (!raw || raw.length > 512 || raw.startsWith(flashcardUndoReceiptPrefix))
    return
  try {
    const value = JSON.parse(raw) as SavedReview
    if (
      value.key === key &&
      /^[a-f0-9-]{36}$/.test(key) &&
      Number.isSafeInteger(value.id) &&
      value.id > 0 &&
      Number.isSafeInteger(value.revision) &&
      value.revision >= 0 &&
      Number.isSafeInteger(value.created) &&
      (value.mode === undefined || value.mode === 'practice') &&
      (value.activityUndo === undefined || value.activityUndo === true) &&
      (value.answeredAt === undefined ||
        typeof value.answeredAt === 'string') &&
      (value.round === undefined || /^[a-f0-9-]{36}$/.test(value.round)) &&
      (value.roundSize === undefined ||
        (Number.isSafeInteger(value.roundSize) &&
          value.roundSize > 0 &&
          value.round)) &&
      (value.rating === 'again' ||
        value.rating === 'remember' ||
        (value.rating === 'undo' && /^[a-f0-9-]{36}$/.test(value.reviewKey)))
    )
      return value
  } catch {
    // A damaged entry must not prevent replaying independent reviews.
  }
  return undefined
}

function retryDelay(error: unknown) {
  const value = error instanceof PrivateAPIError && error.retryAfter
  if (!value) return 0
  const delay = /^\d+$/.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - Date.now()
  return Number.isFinite(delay) ? Math.max(0, delay) : 0
}

// The queue belongs to the verified account. Its lifetime extends beyond
// the React view so an in-app navigation doesn't cancel an accepted review.
class ReviewQueue {
  private readonly scope = reviewScope()
  private readonly prefix = this.scope + ':review:'
  private readonly activityPrefix = this.scope + ':review2:'
  private readonly cooldown = this.scope + ':next'
  private readonly clockContext = crypto.randomUUID()
  private directClock:
    { key: string; clock: AnswerClock; uncertain?: true } | undefined
  private readonly lifetime = new AbortController()
  private readonly listeners = new Set<() => void>()
  private state: SyncState = { pending: 0, issue: '', conflicts: 0 }
  private running = false
  private started = false
  private timer: number | undefined
  private failures = 0
  private next = 0
  private batchLimit = reviewLimit + 1

  active() {
    return (
      !this.lifetime.signal.aborted &&
      this.scope !== undefined &&
      this.scope === reviewScope()
    )
  }

  start() {
    if (this.started || !this.active()) return
    this.started = true
    const signal = this.lifetime.signal
    document.addEventListener(
      SESSION_ENDED,
      () => {
        this.lifetime.abort()
        window.clearTimeout(this.timer)
        try {
          localStorage.removeItem(this.scope + ':mode')
        } catch {}
      },
      { signal }
    )
    window.addEventListener('online', this.resume, { signal })
    window.addEventListener('pageshow', this.resume, { signal })
    window.addEventListener(
      'storage',
      (event) => {
        if (event.key && this.entryPrefix(event.key)) this.wake()
      },
      { signal }
    )
    this.wake()
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  snapshot = () => this.state

  private publish(
    pending: number,
    issue: SyncState['issue'],
    conflict = false,
    pendingAnswerTimes = this.state.pendingAnswerTimes
  ) {
    const conflicts = this.state.conflicts + Number(conflict)
    const receipts = this.undoReceipts()
      .filter(
        ({ recordedAt }) => Date.now() - recordedAt <= undoReceiptLifetimeMs
      )
      .slice(0, undoReceiptLimit)
    const receiptKeys = (type: 'saved' | 'undone-deleted' | 'failed') =>
      receipts.filter(({ result }) => result === type).map(({ key }) => key)
    const savedUndoKeys = receiptKeys('saved')
    const deletedUndoKeys = receiptKeys('undone-deleted')
    const failedUndoKeys = receiptKeys('failed')
    this.state = {
      pending,
      issue: pending ? issue : '',
      conflicts,
      ...(pendingAnswerTimes?.length ? { pendingAnswerTimes } : {}),
      ...(savedUndoKeys.length ? { savedUndoKeys } : {}),
      ...(deletedUndoKeys?.length ? { deletedUndoKeys } : {}),
      ...(failedUndoKeys?.length ? { failedUndoKeys } : {})
    }
    for (const listener of this.listeners) listener()
  }

  private entryPrefix(name: string) {
    if (name.startsWith(this.prefix)) return this.prefix
    if (name.startsWith(this.activityPrefix)) return this.activityPrefix
    return undefined
  }

  private entryName(review: Review) {
    return (
      (isActivityReview(review) ? this.activityPrefix : this.prefix) +
      review.key
    )
  }

  private undoReceipts() {
    try {
      return Object.keys(localStorage)
        .flatMap((name) => {
          const prefix = this.entryPrefix(name)
          if (!prefix) return []
          const receipt = parseUndoReceipt(
            localStorage.getItem(name),
            name.slice(prefix.length)
          )
          return receipt ? [{ ...receipt, name }] : []
        })
        .sort((left, right) => right.recordedAt - left.recordedAt)
    } catch {
      return []
    }
  }

  private answerClock(review: Review): AnswerClock | undefined {
    if (review.answeredAt)
      return { context: this.clockContext, at: performance.now() }
    return undefined
  }

  private clockUncertain(review: Review, clock?: AnswerClock) {
    if (!review.answeredAt || clock?.context !== this.clockContext) return false
    const wallElapsed = Date.now() - Date.parse(review.answeredAt)
    const monotonicElapsed = performance.now() - clock.at
    return Math.abs(wallElapsed - monotonicElapsed) > 1_000
  }

  private entries() {
    const entries: SavedReview[] = []
    if (!this.active()) return entries
    for (const name of Object.keys(localStorage)) {
      const prefix = this.entryPrefix(name)
      if (!prefix) continue
      const review = parseReview(
        localStorage.getItem(name),
        name.slice(prefix.length)
      )
      if (review && name === this.entryName(review)) entries.push(review)
    }
    return entries.sort((a, b) => a.created - b.created)
  }

  enqueue(review: Review) {
    if (!this.active()) return false
    try {
      const entries = this.entries()
      // Reserve one undo even at the limit. Order it after the rating,
      // including on a frozen clock or after a system clock adjustment.
      if (entries.length >= reviewLimit + Number(review.rating === 'undo'))
        return false
      const created = Math.max(Date.now(), (entries.at(-1)?.created ?? 0) + 1)
      const entry = {
        id: review.id,
        key: review.key,
        ...reviewPayload(review),
        created,
        sent: false,
        clock: this.answerClock(review)
      }
      // One atomic key per operation. A concurrent tab's acknowledgement
      // can never overwrite or remove an unrelated pending review.
      const name = this.entryName(review)
      localStorage.setItem(name, JSON.stringify(entry))
      if (!this.active()) {
        localStorage.removeItem(name)
        return false
      }
    } catch {
      return false
    }
    this.wake()
    return true
  }

  // Only retract a rating when we can prove it never left the device.
  // An in-flight request, a lost receipt or a legacy entry needs a server undo.
  async cancelUnsent(key: string) {
    if (!this.active() || !navigator.locks) return false
    try {
      return await navigator.locks.request(
        this.prefix,
        { ifAvailable: true },
        (lock) => {
          if (!lock || !this.active()) return false
          const review = this.entries().find((entry) => entry.key === key)
          if (review?.sent !== false) return false
          localStorage.removeItem(this.entryName(review))
          this.wake()
          return true
        }
      )
    } catch {
      return false
    }
  }

  // If storage is disabled, never advance or debounce a rating in memory.
  // The view waits for an acknowledgement and keeps the key on failure.
  async sendDirect(review: Review) {
    return (await this.sendDirectResult(review)) === 'saved'
  }

  async sendDirectResult(review: Review): Promise<ReviewResult> {
    if (!this.active() || this.state.pending || Date.now() < this.next)
      throw new Error('Review queue unavailable')
    this.next = Date.now() + reviewSpacingMs
    if (this.directClock?.key !== review.key) {
      const clock = this.answerClock(review)
      this.directClock = clock ? { key: review.key, clock } : undefined
    }
    const uncertain =
      this.directClock?.uncertain ||
      this.clockUncertain(review, this.directClock?.clock)
    if (uncertain && this.directClock) this.directClock.uncertain = true
    let result: ReviewResult | undefined
    try {
      const results = await postReviewResults(
        [review],
        uncertain ? [review.key] : []
      )
      result = results[0]
    } catch (failure) {
      this.next = Math.max(this.next, Date.now() + retryDelay(failure))
      throw failure
    }
    // Pace the next card after confirmation, never delay the actual save.
    if (this.next > Date.now()) await wait(this.next - Date.now())
    if (!this.active()) throw new PrivateAPIError(401)
    if (!result) throw new Error('Missing review receipt')
    this.directClock = undefined
    return result
  }

  retry = () => {
    window.clearTimeout(this.timer)
    this.timer = undefined
    this.failures = 0
    this.wake(true)
  }

  private resume = () => {
    void privateSession().then(this.retry, () => {})
  }

  private pendingAnswerTimes(entries: SavedReview[]) {
    return entries.flatMap((entry) =>
      entry.rating !== 'undo' && entry.answeredAt ? [entry.answeredAt] : []
    )
  }

  private wake(retry = false) {
    if (!this.active()) return
    let entries: SavedReview[]
    try {
      entries = this.entries()
    } catch {
      this.publish(this.state.pending, 'blocked')
      return
    }
    const count = entries.length
    this.publish(
      count,
      retry ? '' : this.state.issue,
      false,
      this.pendingAnswerTimes(entries)
    )
    if (!count || this.running || this.timer !== undefined) return
    if (this.state.issue === 'blocked') return
    if (!navigator.onLine) {
      this.publish(count, 'offline')
      return
    }
    this.running = true
    void this.flush()
  }

  private async flush() {
    let delay = 0
    try {
      delay = navigator.locks
        ? await navigator.locks.request(this.prefix, () => this.sendBatch())
        : await this.withLease()
    } catch (failure) {
      if (!this.active()) return
      if (
        failure instanceof PrivateAPIError &&
        failure.status >= 400 &&
        failure.status < 500 &&
        ![408, 429].includes(failure.status)
      ) {
        this.publish(this.state.pending, 'blocked')
        return
      }
      this.publish(this.state.pending, navigator.onLine ? 'retry' : 'offline')
      delay = Math.max(2_000, this.next - Date.now())
    } finally {
      this.running = false
    }
    if (!this.active()) return
    if (!this.state.pending) return
    this.timer = window.setTimeout(
      () => {
        this.timer = undefined
        this.wake(true)
      },
      Math.min(delay, 2_147_483_647)
    )
  }

  // Older browsers without Web Locks use a short, best-effort lease. Recheck
  // ownership before sending. Server idempotency still resolves any race.
  private async withLease() {
    const name = this.scope + ':lease'
    const until = Number(localStorage.getItem(name)?.split(':')[0])
    if (until > Date.now()) return Math.min(1_000, until - Date.now())
    const lease = `${Date.now() + 25_000}:${crypto.randomUUID()}`
    localStorage.setItem(name, lease)
    try {
      await wait(80)
      if (!this.active() || localStorage.getItem(name) !== lease)
        return reviewSpacingMs
      return await this.sendBatch()
    } finally {
      if (localStorage.getItem(name) === lease) localStorage.removeItem(name)
    }
  }

  private async sendBatch() {
    const entries = this.entries().slice(0, this.batchLimit)
    if (!entries.length) return 0
    const now = Date.now()
    const next = Math.max(
      this.next,
      Number(localStorage.getItem(this.cooldown)) || 0
    )
    if (next > now) return next - now
    this.next = now + reviewSpacingMs
    localStorage.setItem(this.cooldown, String(this.next))
    if (!this.active()) {
      localStorage.removeItem(this.cooldown)
      return 0
    }
    let results: ReviewResult[]
    try {
      // Store this before fetch. A request can commit even if the tab closes
      // before we see the acknowledgement.
      const clockUncertainKeys: string[] = []
      for (const entry of entries) {
        const uncertain =
          entry.clockUncertain || this.clockUncertain(entry, entry.clock)
        if (uncertain) clockUncertainKeys.push(entry.key)
        if (entry.sent === false || (uncertain && !entry.clockUncertain)) {
          const name = this.entryName(entry)
          localStorage.setItem(
            name,
            JSON.stringify({
              ...entry,
              sent: true,
              clockUncertain: uncertain || undefined
            })
          )
          if (!this.active()) {
            localStorage.removeItem(name)
            return 0
          }
        }
      }
      results = await postReviewResults(entries, clockUncertainKeys)
    } catch (failure) {
      if (!this.active()) throw failure
      // A previous API release only accepts individual ratings.
      if (
        entries.length > 1 &&
        !entries.some(isActivityReview) &&
        failure instanceof PrivateAPIError &&
        (failure.status === 404 || failure.status === 405)
      ) {
        this.batchLimit = 1
        return 0
      }
      const delay = Math.max(
        retryDelay(failure),
        Math.min(60_000, 2_000 * 2 ** this.failures++)
      )
      this.next = Date.now() + delay
      localStorage.setItem(this.cooldown, String(this.next))
      throw failure
    }
    this.failures = 0
    if (!this.active()) return 0
    const recordedAt = Date.now()
    let conflict = false
    for (const [index, entry] of entries.entries()) {
      const result = results[index]
      const failed = result === 'missing' || result === 'conflict'
      conflict ||= failed
      const name = this.entryName(entry)
      if (entry.rating !== 'undo') localStorage.removeItem(name)
      else {
        // Replace the pending value atomically. Other tabs can read the receipt
        // even when their storage events arrive after the entire batch drains.
        const receipt = `${flashcardUndoReceiptPrefix}${failed ? 'failed' : result}:${recordedAt}`
        localStorage.setItem(name, receipt)
        if (!this.active()) {
          if (localStorage.getItem(name) === receipt)
            localStorage.removeItem(name)
          return 0
        }
      }
    }
    this.undoReceipts().forEach(({ name, recordedAt: time, raw }, index) => {
      if (
        (index >= undoReceiptLimit ||
          recordedAt - time > undoReceiptLifetimeMs) &&
        localStorage.getItem(name) === raw
      )
        localStorage.removeItem(name)
    })
    const pending = this.entries()
    this.publish(pending.length, '', conflict, this.pendingAnswerTimes(pending))
    return Math.max(0, this.next - Date.now())
  }
}

let current: ReviewQueue | undefined

export function flashcardReviews() {
  if (!current?.active()) current = new ReviewQueue()
  return current
}
