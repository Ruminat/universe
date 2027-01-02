import { expect, test, type Page } from '@playwright/test'
import { addSessionCookie, deck, first, second } from './flashcards-fixture.js'

type SentReview = {
  id: number
  key: string
  rating: string
  revision: number
  answeredAt?: string
  mode?: string
  reviewKey?: string
  round?: string
  roundSize?: number
}

test.beforeEach(async ({ context }) => {
  await addSessionCookie(context)
})

test('taking new cards starts a separate logged round after planned reviews', async ({
  page
}) => {
  const items = [second, first]
  const sent: SentReview[] = []
  const days = Array.from({ length: 28 }, (_, index) => ({
    date: new Date(Date.UTC(2026, 5, index + 1)).toISOString().slice(0, 10),
    tracked: true,
    answers: 0,
    unique: 0,
    practice: 0,
    datedBySync: 0
  }))
  await page.route(/\/api\/v1\/flashcards\/activity(?:\?|$)/, (route) => {
    const round = new URL(route.request().url()).searchParams.get('round')
    const accepted = sent.filter((review) => review.round === round).length
    return route.fulfill({
      json: {
        started: true,
        revision: 1,
        timeZone: 'UTC',
        serverNow: '2026-06-28T12:00:00Z',
        trackingSince: '2026-06-01T12:00:00Z',
        nextDayAt: '2026-06-29T00:00:00Z',
        localDate: '2026-06-28',
        currentStreak: Number(sent.length > 0),
        bestStreak: Number(sent.length > 0),
        bestDay: null,
        lifetimeUnique: sent.length,
        dueTomorrow: 12,
        days: days.map((day, index) =>
          index < 27
            ? day
            : { ...day, answers: sent.length, unique: sent.length }
        ),
        achievements: [],
        next: { streak: 2, volume: 5, total: 100 },
        round: round
          ? {
              id: round,
              accepted,
              complete: accepted === 1,
              datedBySync: 0,
              achievements: []
            }
          : null
      }
    })
  })
  await page.route('**/api/v1/flashcards/study?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const summary = {
      total: 2,
      due: items.length,
      newCount: items.filter((item) => item.revision === 0).length
    }
    return route.fulfill({
      json: {
        ...summary,
        activity: { started: true },
        now: new Date().toISOString(),
        decks: [{ deck, ...summary }],
        items: query.has('deck') ? items : []
      }
    })
  })
  await page.route('**/api/v1/flashcards/reviews', (route) => {
    const { reviews, sentAt } = route.request().postDataJSON() as {
      reviews: SentReview[]
      sentAt: string
    }
    expect(Number.isFinite(Date.parse(sentAt))).toBe(true)
    sent.push(...reviews)
    for (const review of reviews) {
      const index = items.findIndex((item) => item.id === review.id)
      if (index >= 0) items.splice(index, 1)
    }
    return route.fulfill({
      json: reviews.map((review) => ({
        key: review.key,
        status: 'saved',
        revision: review.revision + 1
      }))
    })
  })
  await page.goto('/flashcards/')
  await page.getByRole('button', { name: 'Режим занятия' }).click()
  await page.getByRole('button', { name: /^Только повторение/ }).click()
  await page.getByRole('button', { name: `Повторить «${deck}»` }).click()
  await page.getByRole('button', { name: /^Помню/ }).click()
  await page.getByRole('button', { name: 'Взять новые · 1' }).click()
  await page.getByRole('button', { name: /^Не помню/ }).click()
  await expect.poll(() => sent.length).toBe(2)
  expect(sent.map(({ id, roundSize }) => ({ id, roundSize }))).toEqual([
    { id: second.id, roundSize: 1 },
    { id: first.id, roundSize: 1 }
  ])
  expect(sent[0]?.round).toMatch(/^[0-9a-f-]{36}$/)
  expect(sent[1]?.round).toMatch(/^[0-9a-f-]{36}$/)
  expect(sent[0]?.round).not.toBe(sent[1]?.round)
  expect(
    sent.every(({ answeredAt }) =>
      Number.isFinite(Date.parse(answeredAt ?? ''))
    )
  ).toBe(true)
  await expect(page.getByText(/Завтра вернутся 12 карточек/)).toBeVisible()
})

test('a deleted practice card is removed after the undo receipt', async ({
  page
}) => {
  const sent: SentReview[] = []
  const reads: string[] = []
  await page.route('**/api/v1/flashcards/study?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    if (query.has('only')) reads.push(query.get('only') ?? '')
    const summary = { total: 2, due: 0, newCount: 0 }
    return route.fulfill({
      json: {
        ...summary,
        activity: { started: true },
        now: new Date().toISOString(),
        decks: [{ deck, ...summary }],
        items: query.has('deck')
          ? [second, { ...second, id: 3, front: 'Другая карточка' }]
          : []
      }
    })
  })
  await page.route('**/api/v1/flashcards/reviews', (route) => {
    const { reviews } = route.request().postDataJSON() as {
      reviews: SentReview[]
    }
    sent.push(...reviews)
    return route.fulfill({
      json: reviews.map((review) =>
        review.rating === 'undo'
          ? { key: review.key, status: 'undone-deleted' }
          : { key: review.key, status: 'saved', revision: review.revision }
      )
    })
  })
  await page.goto('/flashcards/')
  await page.getByRole('button', { name: 'Тренироваться' }).click()
  await expect(
    page.getByRole('button', { name: 'Показать ответ' })
  ).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect.poll(() => sent.length).toBe(1)
  await page.getByRole('button', { name: 'Отменить оценку' }).click()
  await expect(
    page.getByText('Ответ отменён. Карточка уже удалена.')
  ).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'Другая карточка' })
  ).toBeVisible()
  expect(reads).toEqual([])
  expect(sent[0]).toMatchObject({ mode: 'practice', rating: 'again' })
  expect(sent[1]).toMatchObject({
    mode: 'practice',
    rating: 'undo',
    reviewKey: sent[0]?.key
  })
})

async function mockActivityRound(page: Page) {
  const items = [second, { ...second, id: 3 }, { ...second, id: 4 }]
  const activityReads: { accepted: number; round: string | null }[] = []
  let accepted = 0
  await page.clock.install({ time: new Date('2026-06-28T12:00:00Z') })
  await page.route('**/api/v1/flashcards/study?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const summary = { total: items.length, due: items.length, newCount: 0 }
    return route.fulfill({
      json: {
        ...summary,
        activity: { started: true },
        now: '2026-06-28T12:00:00Z',
        decks: [{ deck, ...summary }],
        items: query.has('deck') ? items : []
      }
    })
  })
  await page.route('**/api/v1/flashcards/reviews', (route) => {
    const { reviews } = route.request().postDataJSON() as {
      reviews: SentReview[]
    }
    accepted += reviews.length
    for (const { id } of reviews) {
      const index = items.findIndex((item) => item.id === id)
      if (index >= 0) items.splice(index, 1)
    }
    return route.fulfill({
      json: reviews.map(({ key, revision }) => ({
        key,
        status: 'saved',
        revision: revision + 1
      }))
    })
  })
  await page.route(/\/api\/v1\/flashcards\/activity(?:\?|$)/, (route) => {
    const round = new URL(route.request().url()).searchParams.get('round')
    activityReads.push({ accepted, round })
    return route.fulfill({
      json: {
        started: true,
        revision: 1,
        timeZone: 'UTC',
        serverNow: '2026-06-28T12:00:00Z',
        trackingSince: '2026-06-01T12:00:00Z',
        nextDayAt: '2026-06-29T00:00:00Z',
        localDate: '2026-06-28',
        currentStreak: Number(accepted > 0),
        bestStreak: Number(accepted > 0),
        bestDay: null,
        lifetimeUnique: accepted,
        dueTomorrow: accepted,
        days: Array.from({ length: 28 }, (_, index) => ({
          date: new Date(Date.UTC(2026, 5, index + 1))
            .toISOString()
            .slice(0, 10),
          tracked: true,
          answers: index === 27 ? accepted : 0,
          unique: index === 27 ? accepted : 0,
          practice: 0,
          datedBySync: 0
        })),
        achievements: [],
        next: { streak: 2, volume: 5, total: 100 },
        round: round && {
          id: round,
          accepted,
          complete: accepted === 3,
          datedBySync: 0,
          achievements: []
        }
      }
    })
  })
  await page.goto('/flashcards/')
  await expect(page.getByText('Один ответ — и день засчитан.')).toBeVisible()
  await page.getByRole('button', { name: /^Начать занятие/ }).click()
  return activityReads
}

test('the diary reads after the first synced answer and at the synced finish', async ({
  page
}) => {
  const reads = await mockActivityRound(page)
  await page.getByRole('button', { name: /^Помню/ }).click()
  await expect
    .poll(() => reads.some(({ accepted }) => accepted === 1))
    .toBe(true)
  const secondSaved = page.waitForResponse('**/api/v1/flashcards/reviews')
  await page.getByRole('button', { name: /^Помню/ }).click()
  await secondSaved
  await page.getByRole('button', { name: /^Помню/ }).click()
  await expect(page.getByText('Завтра вернутся 3 карточки')).toBeVisible()
  expect(reads.filter(({ accepted }) => accepted !== 0)).toEqual([
    { accepted: 1, round: null },
    { accepted: 3, round: expect.stringMatching(/^[0-9a-f-]{36}$/) }
  ])
  expect(reads.filter(({ accepted }) => accepted === 0)).toEqual([
    { accepted: 0, round: null }
  ])
})

test('an offline answer marks today as awaiting synchronization on the deck list', async ({
  context,
  page
}) => {
  const reads = await mockActivityRound(page)
  await context.setOffline(true)
  await page.getByRole('button', { name: /^Не помню/ }).click()
  // Leave the round via the card toolbar while the queued answer is still offline.
  await page.getByRole('button', { name: 'Колоды', exact: true }).click()
  await expect(
    page.getByText('День уточнится после синхронизации.')
  ).toBeVisible()
  await expect(page.locator('[data-state="syncing"]')).toHaveCount(1)
  expect(reads).toHaveLength(1)
  await context.setOffline(false)
  await expect(page.getByText('Сегодня засчитано')).toBeVisible()
  await expect(page.locator('[data-state="syncing"]')).toHaveCount(0)
})
