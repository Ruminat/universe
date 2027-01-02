import { requestPrivate } from '../lib/private-api'
import {
  initializeFlashcardActivity,
  parseFlashcardActivityCapability
} from '../lib/flashcard-activity-api'
import type {
  FlashcardImportCard,
  FlashcardImportResult
} from '../lib/flashcard-import'
import type { Card } from './FlashcardContent'

export type ReviewCard = Card & {
  new?: boolean
  revision: number
  rememberSeconds: number
  againSeconds: number
}

type Deck = {
  deck: string
  total: number
  due: number
  newCount: number
  nextDueAt?: string
}

export type FlashcardStudy = Omit<Deck, 'deck'> & {
  items: ReviewCard[]
  decks: Deck[]
  now: string
  activity?: { started: boolean }
}

export type Rating = 'remember' | 'again'

const studyPath = '/api/v1/flashcards'

function deadline(signal: AbortSignal) {
  return AbortSignal.any([signal, AbortSignal.timeout(10_000)])
}

export async function readFlashcardStudy(
  signal: AbortSignal,
  deck?: string,
  options: { only?: number; practice?: boolean } = {}
) {
  const { only, practice } = options
  const query = new URLSearchParams({
    limit: only !== undefined ? '1' : deck === undefined ? '0' : 'all'
  })
  if (practice) {
    query.set('mode', 'practice')
    query.set('limit', String(practiceBatch))
  }
  if (deck !== undefined) query.set('deck', deck)
  if (only !== undefined) query.set('only', String(only))
  const response = await requestPrivate(`${studyPath}/study?${query}`, {
    signal: deadline(signal)
  })
  const result = (await response.json()) as FlashcardStudy
  const activity = parseFlashcardActivityCapability(result.activity)
  if (activity?.started === false && only === undefined) {
    activity.started = await initializeFlashcardActivity(signal)
  }
  return activity ? { ...result, activity } : result
}

export async function importFlashcards(
  cards: FlashcardImportCard[],
  key: string,
  signal: AbortSignal
) {
  const response = await requestPrivate(`${studyPath}/import`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': key
    },
    body: JSON.stringify({ cards }),
    signal: deadline(signal)
  })
  return (await response.json()) as FlashcardImportResult
}

export const dateLabel = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium',
  timeStyle: 'short'
})

export function intervalLabel(seconds: number) {
  const unit = seconds >= 86400 ? 'day' : seconds >= 3600 ? 'hour' : 'minute'
  const divisor = { day: 86400, hour: 3600, minute: 60 }[unit]
  return new Intl.NumberFormat('ru-RU', {
    style: 'unit',
    unit,
    unitDisplay: 'short'
  }).format(Math.max(1, Math.round(seconds / divisor)))
}

// An empty deck selects all decks. Only this session limits new cards.
export const today = ''
export const newBatch = 5
export const practiceBatch = 10

export function isNew(card: ReviewCard) {
  return card.new ?? card.revision === 0
}

// Keep a local deadline across renders and requests, even if the device's
// clock differs from the server's. A new snapshot supersedes our estimate.
export function scheduledStudy(study: FlashcardStudy) {
  const refreshAt = study.nextDueAt
    ? Date.now() + (Date.parse(study.nextDueAt) - Date.parse(study.now))
    : Infinity
  return { ...study, refreshAt }
}

export function withoutCard<T extends FlashcardStudy>(
  study: T,
  card: ReviewCard
): T {
  const remove = (deck: Omit<Deck, 'deck'>) => ({
    ...deck,
    total: Math.max(0, deck.total - 1),
    due: Math.max(0, deck.due - 1),
    newCount: Math.max(0, deck.newCount - Number(isNew(card)))
  })
  return {
    ...study,
    ...remove(study),
    items: study.items.filter((item) => item.id !== card.id),
    decks: study.decks
      .map((deck) =>
        deck.deck === card.deck ? { ...deck, ...remove(deck) } : deck
      )
      .filter((deck) => deck.total > 0)
  }
}
