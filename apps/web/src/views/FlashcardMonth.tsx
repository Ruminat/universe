import {
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode
} from 'react'
import type { FlashcardActivityDay } from '../lib/flashcard-activity-api'
import { monthDates, weekdayIndex } from '../lib/flashcard-calendar'
import {
  answerCount,
  cardCount,
  dayCount,
  distinctCards
} from '../lib/flashcard-quantities'
import { AwardIcon } from './FlashcardAwardIcon'
import './flashcard-month.css'

const dayStatus = {
  active: 'Засчитано',
  pending: 'Пока без ответа',
  syncing: 'Ответ ждёт синхронизации',
  missed: 'Пропуск · 0 ответов',
  untracked: 'До начала истории'
} as const

const shortStatus = {
  pending: 'пока без ответа',
  syncing: 'в очереди',
  missed: 'пропуск',
  untracked: 'без истории'
} as const

const weekday = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'long',
  timeZone: 'UTC'
})
const dayAndMonth = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC'
})

const keySteps: Partial<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7
}

type MonthDay = {
  date: string
  // Future dates and dates that are still loading have no label.
  state: keyof typeof dayStatus | 'blank'
  label?: string
  result?: string
  brief?: string
  awards: readonly string[]
  level?: number
}

function dayState(
  day: FlashcardActivityDay,
  isToday: boolean,
  hasPending: boolean
): keyof typeof dayStatus {
  if (!day.tracked) return 'untracked'
  if (day.answers > 0) return 'active'
  if (hasPending) return 'syncing'
  return isToday ? 'pending' : 'missed'
}

// The steps follow the daily volume marks.
function volumeLevel(unique: number) {
  if (unique >= 50) return 4
  if (unique >= 25) return 3
  return unique >= 10 ? 2 : 1
}

function dateLabel(date: string, isToday: boolean) {
  const value = new Date(date + 'T00:00:00Z')
  return `${isToday ? 'Сегодня' : weekday.format(value)}, ${dayAndMonth.format(value)}`
}

function describeDay(
  day: FlashcardActivityDay,
  isToday: boolean,
  hasPending: boolean,
  awards: readonly string[]
): MonthDay {
  const state = dayState(day, isToday, hasPending)
  const result: string[] = [dayStatus[state]]
  if (state === 'active') {
    result.push(answerCount(day.answers), distinctCards(day.unique))
    if (day.datedBySync > 0)
      result.push(`по дате синхронизации: ${day.datedBySync}`)
    if (hasPending) result.push('есть ответы в очереди')
  }
  return {
    date: day.date,
    state,
    label: dateLabel(day.date, isToday),
    result: result.join(' · '),
    brief: state === 'active' ? cardCount(day.unique) : shortStatus[state],
    awards: state === 'active' ? awards : [],
    ...(state === 'active' && { level: volumeLevel(day.unique) })
  }
}

function monthSummary(items: readonly MonthDay[]) {
  const active = items.filter(({ state }) => state === 'active').length
  if (!active) return 'Пока без занятий'
  return `${dayCount(active)} с занятиями`
}

export function FlashcardMonth({
  month,
  navigation,
  days,
  today,
  pendingDates,
  awards
}: {
  month: string
  navigation?: ReactNode
  days: readonly FlashcardActivityDay[]
  today: string
  pendingDates: ReadonlySet<string>
  awards: ReadonlyMap<string, readonly string[]>
}) {
  const [selected, setSelected] = useState<string>()
  const [hovered, setHovered] = useState<string>()
  const inspected = hovered ?? selected
  const known = new Map(days.map((day) => [day.date, day]))
  const items = monthDates(month).map((date): MonthDay => {
    const day = known.get(date)
    if (!day || date > today) return { date, state: 'blank', awards: [] }
    return describeDay(
      day,
      date === today,
      pendingDates.has(date),
      awards.get(date) ?? []
    )
  })
  const shown = items.find(({ date }) => date === inspected)
  const tabStop = items.some(
    ({ date, state }) => date === selected && state !== 'blank'
  )
    ? selected
    : items.findLast(({ state }) => state !== 'blank')?.date

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>) {
    const step = keySteps[event.key]
    if (!step || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    const index = items.findIndex(({ date }) => date === selected)
    event.currentTarget
      .closest('ol')
      ?.querySelectorAll(':scope > li')
      .item(index + step)
      ?.querySelector('button')
      ?.focus()
  }

  return (
    <div className='flashcard-month'>
      {navigation}
      <ol key={month} className='flashcard-month__grid' aria-label='Дни месяца'>
        {items.map(({ date, state, label, result, awards, level }, index) => (
          <li
            key={date}
            style={
              {
                '--order': index,
                gridColumnStart: weekdayIndex(date) + 1
              } as CSSProperties
            }
            aria-hidden={state === 'blank' || undefined}
          >
            {state === 'blank' ? (
              <span className='flashcard-month__day' data-state={state} />
            ) : (
              <button
                type='button'
                className='flashcard-month__day'
                aria-label={[label, result, ...awards].join(' · ')}
                aria-current={date === today ? 'date' : undefined}
                data-state={state}
                data-level={level}
                data-inspected={date === inspected}
                tabIndex={date === tabStop ? 0 : -1}
                onKeyDown={moveFocus}
                onFocus={() => setSelected(date)}
                onBlur={() => setSelected(undefined)}
                // Safari does not focus a tapped button.
                onClick={() => setSelected(date)}
                onPointerEnter={({ pointerType }) => {
                  if (pointerType === 'mouse') setHovered(date)
                }}
                onPointerLeave={() => setHovered(undefined)}
              />
            )}
          </li>
        ))}
      </ol>
      <p className='flashcard-month__detail'>
        {shown?.label ? (
          <span aria-hidden='true' className='flashcard-month__selection'>
            {shown.awards.length > 0 && <AwardIcon />}
            <span>
              {dayAndMonth.format(new Date(shown.date + 'T00:00:00Z'))} ·{' '}
              {shown.brief}
            </span>
          </span>
        ) : (
          monthSummary(items)
        )}
      </p>
    </div>
  )
}
