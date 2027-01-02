import { PrivateAPIError, privateFetch } from './private-api'

export const FLASHCARD_ACTIVITY_ZONE_CHANGED = 'flashcards:zone-changed'

export function deviceTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

export type FlashcardActivityDay = {
  date: string
  tracked: boolean
  answers: number
  unique: number
  practice: number
  datedBySync: number
}

type Achievement = {
  id: string
  kind: string
  threshold: number | null
  date: string
}

export type FlashcardActivity = {
  started: true
  revision: number
  serverNow: string
  localDate: string
  nextDayAt: string
  timeZone: string
  trackingSince: string
  currentStreak: number
  bestStreak: number
  bestDay: { date: string; unique: number } | null
  lifetimeUnique: number
  dueTomorrow: number
  days: FlashcardActivityDay[]
  achievements: Achievement[]
  next: { streak: number | null; volume: number | null; total: number | null }
  round: {
    id: string
    accepted: number
    complete: boolean
    datedBySync: number
    achievements: Achievement[]
  } | null
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function threshold(value: unknown): value is number | null {
  return value === null || (count(value) && value > 0)
}

function date(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
}

function timestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function day(value: unknown): value is FlashcardActivityDay {
  return (
    record(value) &&
    date(value.date) &&
    typeof value.tracked === 'boolean' &&
    count(value.answers) &&
    count(value.unique) &&
    count(value.practice) &&
    count(value.datedBySync)
  )
}

function achievements(value: unknown): value is Achievement[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item: unknown) =>
        record(item) &&
        typeof item.id === 'string' &&
        typeof item.kind === 'string' &&
        threshold(item.threshold) &&
        date(item.date)
    )
  )
}

function activity(value: Record<string, unknown>): value is FlashcardActivity {
  const { bestDay, round, next } = value
  return (
    value.started === true &&
    count(value.revision) &&
    timestamp(value.serverNow) &&
    date(value.localDate) &&
    timestamp(value.nextDayAt) &&
    typeof value.timeZone === 'string' &&
    timestamp(value.trackingSince) &&
    count(value.currentStreak) &&
    count(value.bestStreak) &&
    count(value.lifetimeUnique) &&
    count(value.dueTomorrow) &&
    (bestDay === null ||
      (record(bestDay) && date(bestDay.date) && count(bestDay.unique))) &&
    Array.isArray(value.days) &&
    value.days.length === 28 &&
    value.days.every(day) &&
    achievements(value.achievements) &&
    record(next) &&
    threshold(next.streak) &&
    threshold(next.volume) &&
    threshold(next.total) &&
    (round === null ||
      (record(round) &&
        typeof round.id === 'string' &&
        count(round.accepted) &&
        typeof round.complete === 'boolean' &&
        count(round.datedBySync) &&
        achievements(round.achievements)))
  )
}

export function parseFlashcardActivityCapability(value: unknown) {
  if (value === undefined) return undefined
  if (record(value) && typeof value.started === 'boolean')
    return { started: value.started }
  throw new Error('Invalid Flashcards activity capability')
}

export async function readFlashcardActivity(
  round?: string,
  signal?: AbortSignal
) {
  const query = round ? '?' + new URLSearchParams({ round }).toString() : ''
  const response = await privateFetch(`/api/v1/flashcards/activity${query}`, {
    signal: signal ?? null
  })
  if (response.status === 404) return undefined
  if (!response.ok)
    throw new PrivateAPIError(
      response.status,
      response.headers.get('Retry-After')
    )
  const data: unknown = await response.json()
  if (record(data)) {
    if (data.started === false) return { started: false as const }
    if (activity(data)) return data
  }
  throw new Error('Invalid Flashcards activity summary')
}

export async function readFlashcardActivityMonth(
  month: string,
  signal: AbortSignal
) {
  const query = new URLSearchParams({ month }).toString()
  const response = await privateFetch(`/api/v1/flashcards/activity?${query}`, {
    signal
  })
  if (!response.ok)
    throw new PrivateAPIError(
      response.status,
      response.headers.get('Retry-After')
    )
  const data: unknown = await response.json()
  if (
    record(data) &&
    data.month === month &&
    Array.isArray(data.days) &&
    data.days.every(day)
  )
    return data.days
  throw new Error('Invalid Flashcards activity month')
}

export class FlashcardActivityZoneMismatch extends Error {
  constructor(
    readonly currentDate: string,
    readonly requestedDate: string,
    readonly nextAllowedAt: string | null
  ) {
    super('activity zone date mismatch')
  }
}

export async function setFlashcardActivityZone(
  revision: number,
  timeZone: string,
  signal: AbortSignal
) {
  const response = await privateFetch('/api/v1/flashcards/activity/zone', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID()
    },
    body: JSON.stringify({ revision, timeZone }),
    signal
  })
  if (response.ok) return
  if (response.status === 409) {
    const data: unknown = await response.json()
    if (
      record(data) &&
      date(data.currentDate) &&
      date(data.requestedDate) &&
      (data.nextAllowedAt === null || timestamp(data.nextAllowedAt))
    ) {
      throw new FlashcardActivityZoneMismatch(
        data.currentDate,
        data.requestedDate,
        data.nextAllowedAt
      )
    }
  }
  throw new PrivateAPIError(
    response.status,
    response.headers.get('Retry-After')
  )
}

// Revision zero only initializes the account. A competing device may have
// initialized it first, in which case its remembered zone takes precedence.
export async function initializeFlashcardActivity(signal: AbortSignal) {
  try {
    await setFlashcardActivityZone(
      0,
      deviceTimeZone(),
      AbortSignal.any([signal, AbortSignal.timeout(2_000)])
    )
  } catch (error) {
    signal.throwIfAborted()
    return error instanceof PrivateAPIError && error.status === 409
  }
  return true
}
