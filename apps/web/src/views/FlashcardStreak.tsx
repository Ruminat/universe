import { useEffect, useRef, type ReactNode } from 'react'
import { dayCount } from '../lib/flashcard-quantities'
import { AwardIcon } from './FlashcardAwardIcon'
import { launchConfetti } from './FlashcardConfetti'
import './flashcard-streak.css'

type Flame = 'lit' | 'waiting' | 'unlit'

// The flame grows with the streak.
function flameSize(streak: number) {
  if (streak >= 30) return 4
  if (streak >= 7) return 3
  return streak >= 3 ? 2 : 1
}

function FlameImage({ flame, streak }: { flame: Flame; streak: number }) {
  return (
    <svg
      className='flashcard-flame'
      viewBox='0 0 48 56'
      aria-hidden='true'
      data-flame={flame}
      data-size={flameSize(streak)}
    >
      <path d='M24 2c3 10 16 17 16 32 0 12-7 20-16 20S8 46 8 34c0-7 4-12 7-17 1 5 3 7 5 8-1-9 0-17 4-23Z' />
      <path d='M25 20c2 7 9 11 9 20 0 8-4 13-10 13s-10-5-10-12c0-5 3-8 5-11 1 3 2 4 4 5-1-6 0-11 2-15Z' />
      <path d='M24 35c2 4 5 6 5 11 0 4-2 7-5 7s-5-3-5-7c0-4 3-7 5-11Z' />
    </svg>
  )
}

export function FlashcardStreak({
  streak,
  answeredToday,
  pending,
  awards,
  children
}: {
  streak: number
  answeredToday: boolean
  pending: boolean
  awards: readonly string[]
  children?: ReactNode
}) {
  const stopConfetti = useRef<() => void>(undefined)
  useEffect(() => () => stopConfetti.current?.(), [])

  // The title already names a streak award.
  const streakTitle = `${dayCount(streak)} подряд`
  const otherAwards = awards.filter((award) => award !== streakTitle)
  let flame: Flame = 'unlit'
  let title = streak > 0 ? streakTitle : 'Зажгите огонёк'
  // One line under the title: what to do now, a new award or the next goal.
  let text: ReactNode =
    streak > 0
      ? 'Один ответ — и огонёк загорится снова.'
      : 'Один ответ — и день засчитан.'
  if (answeredToday) {
    flame = 'lit'
    text = otherAwards.length > 0 && (
      <span className='flashcard-streak__award'>
        <AwardIcon />
        {otherAwards.join(' · ')}
      </span>
    )
  } else if (pending) {
    flame = 'waiting'
    if (streak === 0) title = 'Ответ сохранён'
    text = 'День уточнится после синхронизации.'
  }

  const image = <FlameImage flame={flame} streak={streak} />
  return (
    <div className='flashcard-streak' data-flame={flame}>
      {answeredToday ? (
        <button
          type='button'
          className='flashcard-streak__flame'
          aria-label='Отпраздновать серию'
          onClick={({ currentTarget }) => {
            stopConfetti.current?.()
            stopConfetti.current = launchConfetti(currentTarget, 24, 0.6)
          }}
        >
          {image}
        </button>
      ) : (
        <span className='flashcard-streak__flame'>{image}</span>
      )}
      <div className='flashcard-streak__text'>
        <output>
          <span className='flashcard-streak__title'>{title}</span>
          {answeredToday && <span className='sr-only'>Сегодня засчитано</span>}
          {text}
        </output>
        {answeredToday && !text && children}
      </div>
    </div>
  )
}
