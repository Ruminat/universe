import { expect, test } from '@playwright/test'

const deck = 'Время'
const now = '2026-01-01T00:00:00Z'
const review = '**/api/v1/flashcards/*/review'

function card(id: number, revision = 0) {
  return {
    deck,
    id,
    revision,
    front: `Вопрос ${id}`,
    back: `Ответ ${id}`,
    againSeconds: 60,
    rememberSeconds: revision ? 600 : 86400
  }
}

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([
    {
      name: '__Host-universe',
      value: 'universe-browser-fixture-session',
      url: 'https://localhost:14321',
      secure: true,
      httpOnly: true,
      sameSite: 'Strict'
    }
  ])
  // Deliberately different from the server clock.
  await page.clock.install({ time: new Date('2026-07-01T08:00:00Z') })
})

test('Today prioritizes reviews across decks and caps only new cards across pages', async ({
  page
}) => {
  const items = Array.from({ length: 14 }, (_, index) => ({
    ...card(index + 1, index < 7 ? 1 : 0),
    deck: index % 2 ? 'Другая' : deck
  }))
  await page.route('**/api/v1/flashcards/study?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    expect(query.get('deck') || '').toBe('')
    function counts(batch: typeof items) {
      return {
        total: batch.length,
        due: batch.length,
        newCount: batch.filter((item) => !item.revision).length
      }
    }
    return route.fulfill({
      json: {
        ...counts(items),
        now,
        decks: [deck, 'Другая'].map((deck) => ({
          deck,
          ...counts(items.filter((item) => item.deck === deck))
        })),
        items: query.get('limit') === '0' ? [] : items
      }
    })
  })
  await page.route(review, (route) => {
    const item = items.shift()!
    expect(route.request().url()).toContain('/' + item.id + '/review')
    return route.fulfill({ json: { revision: item.revision + 1 } })
  })
  await page.goto('/flashcards/')
  await expect(page.getByText('Повторить 7 · Новых 5 из 7')).toBeVisible()
  await page.getByRole('button', { name: 'Заниматься' }).click()
  for (let id = 1; id <= 12; id++) {
    await expect(page.getByText('Вопрос ' + id, { exact: true })).toBeVisible()
    await expect(
      page.getByText('Осталось · ' + (13 - id), { exact: true })
    ).toBeVisible()
    await expect(
      page.getByRole('heading', {
        name: 'Сегодня · ' + (id % 2 ? deck : 'Другая')
      })
    ).toBeVisible()
    await page.getByRole('button', { name: /Показать ответ/ }).click()
    await page.getByRole('button', { name: /^Помню/ }).click()
    await expect.poll(() => items.length).toBe(14 - id)
    await page.clock.fastForward(1_100)
  }
  await expect(page.getByText('Занятие завершено')).toBeVisible()
  await expect(page.getByText('Вопрос 13', { exact: true })).toBeHidden()
  await page.getByRole('button', { name: 'Ещё новых · 2' }).click()
  await expect(page.getByText('Вопрос 13', { exact: true })).toBeVisible()
})
