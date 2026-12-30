import { PrivateAPIError, SESSION_ENDED } from './private-api'
import { postReviews, type Review } from './flashcard-review-api'
import { reviewScope } from './flashcard-storage'

type SavedReview = Review & { created: number; sent?: boolean }
type SyncState = {
  pending: number
  issue: '' | 'offline' | 'retry' | 'blocked'
  conflicts: number
}

const reviewSpacingMs = 1_000
export const reviewLimit = 24

function wait(delay: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, delay))
}

// Never persist a prompt, answer, deck name or session credential.
function parseReview(raw: string | null, key: string) {
  if (!raw || raw.length > 512) return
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
  private readonly cooldown = this.scope + ':next'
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
    window.addEventListener('online', this.retry, { signal })
    window.addEventListener('pageshow', this.retry, { signal })
    window.addEventListener(
      'storage',
      (event) => {
        if (event.key?.startsWith(this.prefix)) this.wake()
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
    conflict = false
  ) {
    const conflicts = this.state.conflicts + Number(conflict)
    this.state = { pending, issue: pending ? issue : '', conflicts }
    for (const listener of this.listeners) listener()
  }

  private entries() {
    const entries: SavedReview[] = []
    if (!this.active()) return entries
    for (const name of Object.keys(localStorage)) {
      if (!name.startsWith(this.prefix)) continue
      const review = parseReview(
        localStorage.getItem(name),
        name.slice(this.prefix.length)
      )
      if (review) entries.push(review)
    }
    return entries.sort((a, b) => a.created - b.created)
  }

  enqueue({ id, revision, rating, key, reviewKey }: Review) {
    if (!this.active()) return false
    try {
      const entries = this.entries()
      // Reserve one undo even at the limit. Order it after the rating,
      // including on a frozen clock or after a system clock adjustment.
      if (entries.length >= reviewLimit + Number(rating === 'undo'))
        return false
      const created = Math.max(Date.now(), (entries.at(-1)?.created ?? 0) + 1)
      const entry = {
        id,
        revision,
        rating,
        key,
        reviewKey,
        created,
        sent: false
      }
      // One atomic key per operation. A concurrent tab's acknowledgement
      // can never overwrite or remove an unrelated pending review.
      localStorage.setItem(this.prefix + key, JSON.stringify(entry))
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
          const name = this.prefix + key
          if (parseReview(localStorage.getItem(name), key)?.sent !== false)
            return false
          localStorage.removeItem(name)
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
    if (!this.active() || this.state.pending || Date.now() < this.next)
      throw new Error('Review queue unavailable')
    this.next = Date.now() + reviewSpacingMs
    let saved: boolean
    try {
      saved = await postReviews([review])
    } catch (failure) {
      this.next = Math.max(this.next, Date.now() + retryDelay(failure))
      throw failure
    }
    // Pace the next card after confirmation, never delay the actual save.
    if (this.next > Date.now()) await wait(this.next - Date.now())
    return saved
  }

  retry = () => {
    window.clearTimeout(this.timer)
    this.timer = undefined
    this.failures = 0
    this.wake(true)
  }

  private wake(retry = false) {
    if (!this.active()) return
    let count: number
    try {
      count = this.entries().length
    } catch {
      this.publish(this.state.pending, 'blocked')
      return
    }
    this.publish(count, retry ? '' : this.state.issue)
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
    await wait(80)
    if (localStorage.getItem(name) !== lease) return reviewSpacingMs
    try {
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
    let saved: boolean
    try {
      // Store this before fetch. A request can commit even if the tab closes
      // before we see the acknowledgement.
      for (const entry of entries) {
        if (entry.sent === false)
          localStorage.setItem(
            this.prefix + entry.key,
            JSON.stringify({ ...entry, sent: true })
          )
      }
      saved = await postReviews(entries)
    } catch (failure) {
      if (!this.active()) throw failure
      // A previous API release only accepts individual ratings.
      if (
        entries.length > 1 &&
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
    for (const entry of entries)
      localStorage.removeItem(this.prefix + entry.key)
    this.publish(this.entries().length, '', !saved)
    return Math.max(0, this.next - Date.now())
  }
}

let current: ReviewQueue | undefined

export function flashcardReviews() {
  if (!current?.active()) current = new ReviewQueue()
  return current
}
