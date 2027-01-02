import type { FlashcardActivity } from './flashcard-activity-api'
import { formatFlashcardCount } from './flashcard-import'
import { dayCount } from './flashcard-quantities'

export type FlashcardAchievement = FlashcardActivity['achievements'][number]

export function achievementLabel({ kind, threshold }: FlashcardAchievement) {
  if (kind === 'firstFinish') return 'Первое занятие в дневнике'
  if (kind === 'record') return 'Личный рекорд'
  if (threshold === null) return undefined
  if (kind === 'streak') return `${dayCount(threshold)} подряд`
  if (kind === 'volume') return `${formatFlashcardCount(threshold)} за день`
  if (kind === 'total') return `${formatFlashcardCount(threshold)} за всё время`
  return undefined
}

// One day can pass several marks of a kind; only the highest is worth showing.
export function awardsByDate(achievements: readonly FlashcardAchievement[]) {
  const best = new Map<string, Map<string, FlashcardAchievement>>()
  for (const item of achievements) {
    if (item.kind === 'streak' && item.threshold === 1) continue
    const day = best.get(item.date) ?? new Map<string, FlashcardAchievement>()
    if ((day.get(item.kind)?.threshold ?? 0) <= (item.threshold ?? 0))
      day.set(item.kind, item)
    best.set(item.date, day)
  }
  return new Map(
    [...best].map(([date, day]) => [
      date,
      [...day.values()].flatMap((item) => achievementLabel(item) ?? [])
    ])
  )
}
