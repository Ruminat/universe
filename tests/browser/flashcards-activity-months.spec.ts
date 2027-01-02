import { expect, test } from '@playwright/test'
import { addSessionCookie, deck } from './flashcards-fixture.js'

const localDate = '2026-06-28'
const since = '2026-04-10'
const missed = ['2026-05-14', '2026-06-06', '2026-06-20']
const volumes = [3, 12, 28, 6, 16, 10, 4]

function day(date: string) {
  const counted = date >= since && date <= localDate && !missed.includes(date)
  const answers = counted ? (volumes[Number(date.slice(8)) % 7] ?? 0) : 0
  return {
    date,
    tracked: date >= since,
    answers,
    unique: answers,
    practice: 0,
    datedBySync: 0
  }
}

function daysFrom(start: string, count: number) {
  return Array.from({ length: count }, (_, index) =>
    day(
      new Date(Date.parse(start) + index * 86_400_000)
        .toISOString()
        .slice(0, 10)
    )
  )
}

test('older months load on demand and can be retried', async ({
  context,
  page
}) => {
  await addSessionCookie(context)
  const reads: string[] = []
  let fails = true
  await page.route('**/api/v1/flashcards/study?*', (route) => {
    const summary = { total: 40, due: 12, newCount: 4 }
    return route.fulfill({
      json: {
        ...summary,
        activity: { started: true },
        now: localDate + 'T12:00:00Z',
        decks: [{ deck, ...summary }],
        items: []
      }
    })
  })
  await page.route(/\/flashcards\/activity(?:\?|$)/, (route) => {
    const month = new URL(route.request().url()).searchParams.get('month')
    if (month) {
      reads.push(month)
      if (fails) return route.fulfill({ status: 503 })
      const count = month === '2026-04' ? 30 : 31
      return route.fulfill({
        json: { started: true, month, days: daysFrom(month + '-01', count) }
      })
    }
    return route.fulfill({
      json: {
        started: true,
        revision: 1,
        timeZone: 'UTC',
        serverNow: localDate + 'T12:00:00Z',
        trackingSince: since + 'T12:00:00Z',
        nextDayAt: '2026-06-29T00:00:00Z',
        localDate,
        currentStreak: 8,
        bestStreak: 34,
        bestDay: null,
        lifetimeUnique: 300,
        dueTomorrow: 12,
        days: daysFrom('2026-06-01', 28),
        achievements: [
          { id: 'streak.7', kind: 'streak', threshold: 7, date: '2026-04-16' }
        ],
        next: { streak: 14, volume: 5, total: 500 },
        round: null
      }
    })
  })
  await page.goto('/flashcards/')
  const diary = page.getByRole('region', { name: 'Дневник занятий' })
  await expect(diary.getByText('26 дней с занятиями')).toBeVisible()
  expect(reads).toEqual([])

  const previous = diary.getByRole('button', { name: 'Предыдущий месяц' })
  await previous.click()
  await expect(
    diary.getByText('Не удалось загрузить месяц целиком.')
  ).toBeVisible()
  fails = false
  await diary.getByRole('button', { name: 'Повторить' }).click()
  await expect(diary.getByText('30 дней с занятиями')).toBeVisible()

  await previous.click()
  await expect(diary.getByText('21 день с занятиями')).toBeVisible()
  await expect(
    diary.getByRole('button', { name: /, 16 апреля.*7 дней подряд/ })
  ).toBeVisible()
  await expect(previous).toHaveAttribute('aria-disabled', 'true')
  expect(new Set(reads)).toEqual(new Set(['2026-05', '2026-04']))
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(390)
})
