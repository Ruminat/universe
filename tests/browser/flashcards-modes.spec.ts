import { expect, test } from '@playwright/test'
import {
  addSessionCookie,
  deck,
  first,
  mockQueue,
  review,
  second
} from './flashcards-fixture.js'

test.beforeEach(async ({ context }) => {
  await addSessionCookie(context)
})

test('Review mode persists and waits for explicit consent to show new cards', async ({
  page
}) => {
  const items = [second, first]
  await mockQueue(page, () => items)
  await page.route(review, (route) => {
    expect(route.request().url()).toContain('/2/review')
    items.shift()
    return route.fulfill({ json: { revision: 4 } })
  })
  await page.goto('/flashcards/')
  const modes = page.getByRole('button', { name: 'Режим занятия' })
  await modes.click()
  await page.getByRole('button', { name: /^Только повторение/ }).click()
  await expect(modes).toBeFocused()
  await page.reload()
  await page.getByRole('button', { name: `Повторить «${deck}»` }).click()
  await expect(page.getByText('Осталось · 1')).toBeVisible()
  await page.getByRole('button', { name: /^Помню/ }).click()
  await expect(page.getByText('Занятие завершено')).toBeVisible()
  await expect(page.getByRole('heading', { name: first.front })).toBeHidden()
  await page.getByRole('button', { name: 'Взять новые · 1' }).click()
  await expect(page.getByRole('heading', { name: first.front })).toBeVisible()
})

test('Practice after clearing the schedule keeps ratings and undo local across rounds', async ({
  page
}) => {
  const writes: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/flashcards/') && request.method() !== 'GET')
      writes.push(request.method())
  })
  const rounds: string[] = []
  await page.route('**/api/v1/flashcards/study?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const summary = {
      total: 1,
      due: 0,
      newCount: 0,
      nextDueAt: '2030-01-01T00:00:00Z'
    }
    if (query.has('deck')) {
      expect(query.get('mode')).toBe('practice')
      expect(query.get('limit')).toBe('10')
      rounds.push(query.get('deck')!)
    }
    return route.fulfill({
      json: {
        ...summary,
        decks: [{ deck, ...summary }],
        now: new Date().toISOString(),
        items: query.has('deck') ? [second] : []
      }
    })
  })
  await page.goto('/flashcards/')
  await page.getByRole('button', { name: 'Тренироваться' }).click()
  const question = page.getByRole('heading', { name: second.front })
  await expect(question).toBeVisible()
  await expect(page.locator('[data-rating] small')).toHaveCount(0)
  await page.keyboard.press('ArrowLeft')
  await page.getByRole('button', { name: 'Отменить оценку' }).click()
  await expect(question).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await page.getByText('Подробности занятия').click()
  await expect(page.getByText('Расписание не изменилось')).toBeVisible()
  await page.getByRole('button', { name: 'Ещё раунд · 1' }).click()
  await expect(question).toBeVisible()
  await page.getByRole('button', { name: 'Колоды' }).click()
  await page
    .getByRole('button', { name: `Открыть тренировку «${deck}»` })
    .click()
  await expect(question).toBeVisible()
  expect(rounds).toEqual(['', '', deck])
  expect(writes).toEqual([])
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) => key.includes(':review:'))
    )
  ).toEqual([])
})

test('The mode picker fits short screens and a new-only deck cannot start practice', async ({
  page
}) => {
  await mockQueue(page, () => [first])
  await page.goto('/flashcards/')
  const toggle = page.getByRole('button', { name: 'Режим занятия' })
  const menu = page.getByRole('group', { name: 'Режим занятия' })
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 667, height: 375 }
  ]) {
    await page.setViewportSize(viewport)
    await toggle.press('Enter')
    await expect(menu).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Tab')
    await expect(menu.getByRole('button', { name: /^По плану/ })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(toggle).toBeFocused()
  }
  await toggle.click()
  await menu.getByRole('button', { name: /^Свободная тренировка/ }).click()
  await expect(
    page.getByRole('button', { name: 'Тренироваться' })
  ).toBeDisabled()
  await expect(page.getByRole('link', { name: /Все карточки/ })).toBeEnabled()
  await toggle.click()
  await menu.getByRole('button', { name: /^По плану/ }).click()
  await expect(page.getByRole('button', { name: 'Заниматься' })).toBeEnabled()
})
