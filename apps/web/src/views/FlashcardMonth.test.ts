import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { monthDates } from '../lib/flashcard-calendar'
import type { FlashcardActivityDay } from '../lib/flashcard-activity-api'
import { FlashcardMonth } from './FlashcardMonth'

const today = '2027-02-16'

// Tracking starts on 3 February; 13 February is missed.
const days: readonly FlashcardActivityDay[] = monthDates('2027-02')
  .filter((date) => date <= today)
  .map((date) => {
    const tracked = date >= '2027-02-03'
    const answers = tracked && date !== '2027-02-13' && date !== today ? 16 : 0
    return {
      date,
      tracked,
      answers,
      unique: Math.min(answers, 12),
      practice: 0,
      datedBySync: 0
    }
  })

function renderMonth({
  month = '2027-02',
  monthDays = days,
  pendingDates = []
}: {
  month?: string
  monthDays?: readonly FlashcardActivityDay[]
  pendingDates?: readonly string[]
} = {}) {
  return renderToStaticMarkup(
    createElement(FlashcardMonth, {
      month,
      days: monthDays,
      today,
      pendingDates: new Set(pendingDates),
      awards: new Map([['2027-02-05', ['3 дня подряд']]])
    })
  )
}

describe('FlashcardMonth', () => {
  it('names the date, state, answers and awards of every past day', () => {
    const markup = renderMonth()

    expect(markup).toContain('вторник, 2 февраля · До начала истории')
    expect(markup).toContain(
      'пятница, 5 февраля · Засчитано · 16 ответов · 12 разных карточек · 3 дня подряд'
    )
    expect(markup).toContain('суббота, 13 февраля · Пропуск · 0 ответов')
    expect(markup).toContain('Сегодня, 16 февраля · Пока без ответа')
    expect(markup).toContain('12 дней с занятиями')
  })

  it('shows the whole month with the future days left empty', () => {
    const markup = renderMonth()

    expect(markup.match(/<li/g)).toHaveLength(28)
    expect(markup.match(/data-state="blank"/g)).toHaveLength(12)
  })

  it('brightens a day at each daily volume mark', () => {
    const uniqueByDate = [1, 9, 10, 24, 25, 49, 50]
    const monthDays = days.slice(2, 9).map((day, index) => ({
      ...day,
      answers: 50,
      unique: uniqueByDate[index] ?? 0
    }))
    const cells = renderMonth({ monthDays }).match(
      /<button[^>]*data-level[^>]*>/g
    )

    expect(cells?.map((cell) => /data-level="(\d)"/.exec(cell)?.[1])).toEqual([
      '1',
      '1',
      '2',
      '2',
      '3',
      '3',
      '4'
    ])
  })

  it('opens on today and keeps one day in the tab order', () => {
    const markup = renderMonth()

    expect(markup.match(/aria-current="date"/g)).toHaveLength(1)
    expect(markup.match(/tabindex="0"/gi)).toHaveLength(1)
    expect(markup).toMatch(/<button[^>]*aria-current="date"[^>]*tabindex="0"/i)
  })

  it('opens a past month on its last day and shows no day details', () => {
    const monthDays = monthDates('2027-01').map((date) => ({
      date,
      tracked: true,
      answers: 4,
      unique: 4,
      practice: 0,
      datedBySync: 0
    }))
    const markup = renderMonth({ month: '2027-01', monthDays })

    expect(markup).toMatch(/<button[^>]*31 января[^>]*tabindex="0"/i)
    expect(markup).toContain('31 день с занятиями')
    expect(markup).not.toContain('flashcard-month__selection')
  })

  it('distinguishes queued answers from days without answers', () => {
    const markup = renderMonth({ pendingDates: [today, '2027-02-13'] })

    expect(markup).toContain('Сегодня, 16 февраля · Ответ ждёт синхронизации')
    expect(markup.match(/data-state="syncing"/g)).toHaveLength(2)
    expect(markup).not.toContain('data-state="missed"')
  })
})
