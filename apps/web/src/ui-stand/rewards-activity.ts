import type {
  FlashcardActivity,
  FlashcardActivityDay
} from '../lib/flashcard-activity-api'
import { monthDates, shiftDate } from '../lib/flashcard-calendar'

const volumes = [12, 4, 28, 6, 54, 16, 8, 3, 30, 11, 2]
const streakMarks = [1, 2, 3, 7, 14, 21, 30, 60, 100]
const volumeMarks = [5, 10, 25, 50]

export type StandHistory = {
  today: string
  since: string
  missed: readonly string[]
  answers: number
  unique: number
}

function standDay(date: string, history: StandHistory): FlashcardActivityDay {
  const { today, since, missed } = history
  const isPast = date >= since && date < today && !missed.includes(date)
  const volume = volumes[Number(date.slice(8)) % volumes.length] ?? 0
  const past = isPast ? volume : 0
  return {
    date,
    tracked: date >= since,
    answers: date === today ? history.answers : past,
    unique: date === today ? history.unique : past,
    practice: 0,
    datedBySync: 0
  }
}

export function standMonth(month: string, history: StandHistory) {
  return monthDates(month).map((date) => standDay(date, history))
}

export function standActivity(history: StandHistory): FlashcardActivity {
  const { today, since } = history
  const achievements: FlashcardActivity['achievements'] = []
  const award = (kind: string, threshold: number, date: string) => {
    const id = `${kind}.${threshold}`
    if (!achievements.some((item) => item.id === id))
      achievements.push({ id, kind, threshold, date })
  }
  let streak = 0
  let bestStreak = 0
  let bestDay: FlashcardActivity['bestDay'] = null
  let lifetimeUnique = 0
  for (let date = since; date <= today; date = shiftDate(date, 1)) {
    const { answers, unique } = standDay(date, history)
    if (!answers) {
      if (date < today) streak = 0
      continue
    }
    if (!achievements.length)
      achievements.push({
        id: 'first.finish',
        kind: 'firstFinish',
        threshold: null,
        date
      })
    streak++
    lifetimeUnique += unique
    bestStreak = Math.max(bestStreak, streak)
    if (unique > (bestDay?.unique ?? 0)) bestDay = { date, unique }
    if (streakMarks.includes(streak)) award('streak', streak, date)
    for (const mark of volumeMarks)
      if (unique >= mark) award('volume', mark, date)
  }
  return {
    started: true,
    revision: 1,
    serverNow: today + 'T12:00:00Z',
    localDate: today,
    nextDayAt: shiftDate(today, 1) + 'T00:00:00Z',
    timeZone: 'UTC',
    trackingSince: since + 'T08:00:00Z',
    currentStreak: streak,
    bestStreak,
    bestDay,
    lifetimeUnique,
    dueTomorrow: 12,
    days: Array.from({ length: 28 }, (_, index) =>
      standDay(shiftDate(today, index - 27), history)
    ),
    achievements,
    next: {
      streak: streakMarks.find((mark) => mark > streak) ?? null,
      volume: volumeMarks.find((mark) => mark > history.unique) ?? null,
      total: null
    },
    round: null
  }
}
