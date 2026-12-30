import { devices, type Page } from '@playwright/test'
export { addSessionCookie } from './session-fixture.js'

export const deck = 'Тестовая колода'

export const first = {
  id: 1,
  deck,
  front: 'Первый вопрос',
  back: 'Первый ответ',
  revision: 0,
  rememberSeconds: 86400,
  againSeconds: 60
}

export const second = {
  ...first,
  id: 2,
  front: 'Второй вопрос',
  back: 'Второй ответ',
  revision: 3,
  rememberSeconds: 604800
}

export const review = '**/api/v1/flashcards/*/review'

export const desktopDevice = {
  userAgent: devices['Desktop Chrome'].userAgent,
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
  viewport: { width: 1280, height: 900 }
}

export async function mockQueue(
  page: Page,
  cards: () => (typeof first)[],
  total = cards().length,
  nextDueAt = '2027-01-01T10:00:00Z'
) {
  await page.route('**/api/v1/flashcards/study?*', (route) => {
    const items = cards()
    const query = new URL(route.request().url()).searchParams
    const summary = {
      total,
      due: items.length,
      newCount: items.filter((item) => item.revision === 0).length,
      nextDueAt: items.length ? undefined : nextDueAt
    }
    return route.fulfill({
      json: {
        ...summary,
        now: '2026-12-12T10:00:00Z',
        items: query.has('deck') ? items : [],
        decks: total ? [{ deck, ...summary }] : []
      }
    })
  })
}

export async function start(page: Page) {
  await page.goto('/flashcards/')
  await page.getByRole('button', { name: /^Начать занятие/ }).click()
}
