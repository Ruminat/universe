import { expect, test } from '@playwright/test'
import {
  addSessionCookie,
  deck,
  desktopDevice,
  first,
  mockQueue,
  review,
  second,
  start
} from './flashcards-fixture.js'

test.beforeEach(async ({ context }) => {
  await addSessionCookie(context)
})

test.describe('desktop', () => {
  test.use(desktopDevice)

  test('Space flips either way and arrows rate without revealing the answer', async ({
    page
  }) => {
    let queue = [first, second]
    await mockQueue(page, () => queue)
    const ratings: unknown[] = []
    await page.route(review, async (route) => {
      expect(
        await route.request().headerValue('X-Universe-Session')
      ).toBeTruthy()
      ratings.push(route.request().postDataJSON())
      queue = queue.slice(1)
      await route.fulfill({
        json: { revision: route.request().postDataJSON().revision + 1 }
      })
    })
    await start(page)
    await expect(page.getByRole('heading', { name: first.front })).toBeVisible()
    await expect(page.getByText(first.back)).toBeHidden()
    await expect(page.getByText(second.front)).toBeHidden()
    await expect(
      page.getByRole('button', { name: /Помню.*1 дн/ })
    ).toBeVisible()
    await expect(page.getByRole('button', { name: /^Не помню/ })).toBeVisible()
    await page.keyboard.press('Space')
    await expect(page.getByText(first.back, { exact: true })).toBeVisible()
    await page.keyboard.press('Space')
    await expect(page.getByText(first.back, { exact: true })).toBeHidden()
    await expect(
      page.getByRole('button', { name: 'Показать ответ' })
    ).toBeFocused()
    expect(ratings).toHaveLength(0)
    await page.keyboard.press('ArrowRight')
    await expect(
      page.getByRole('heading', { name: second.front })
    ).toBeVisible()
    await expect(page.getByText(second.back)).toBeHidden()
    // The fixture mocks single reviews. Let the first answer reach that route
    // before the next keypress can put both answers in a batch.
    await expect.poll(() => ratings).toHaveLength(1)
    await page.keyboard.press('ArrowLeft')
    await expect(
      page.getByRole('heading', { name: 'Занятие завершено' })
    ).toBeVisible()
    await page.getByText('Подробности занятия').click()
    await expect(page.getByText(/Следующее повторение/)).toBeVisible()
    expect(ratings).toEqual([
      { revision: 0, rating: 'remember' },
      { revision: 3, rating: 'again' }
    ])
    await page.getByRole('button', { name: 'К колодам' }).click()
    await expect(page.getByRole('heading', { name: deck })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Открыть/ })).toBeVisible()
  })
})

test.describe('desktop keyboard focus', () => {
  test.use(desktopDevice)

  test('Reveal keeps visible focus and rating buttons keep native keyboard activation', async ({
    page
  }) => {
    let queue = [first, second]
    await mockQueue(page, () => queue)
    const ratings: string[] = []
    await page.route(review, async (route) => {
      ratings.push(route.request().postDataJSON().rating)
      queue = queue.slice(1)
      await route.fulfill({
        json: { revision: route.request().postDataJSON().revision + 1 }
      })
    })
    await start(page)
    const show = page.getByRole('button', { name: 'Показать ответ' })
    const hide = page.getByRole('button', { name: 'Скрыть ответ' })
    await expect(show).toBeFocused()
    await expect(show).toHaveCSS('outline-style', 'solid')
    await page.keyboard.press('Space')
    await expect(page.getByText(first.back, { exact: true })).toBeVisible()
    await expect(hide).toBeFocused()
    await expect(hide).toHaveCSS('outline-style', 'solid')
    await page.keyboard.press('Space')
    await expect(page.getByText(first.back, { exact: true })).toBeHidden()
    await expect(show).toBeFocused()
    await page.getByRole('button', { name: 'Колоды' }).focus()
    await page.keyboard.press('ArrowRight')
    expect(ratings).toEqual([])
    await page.getByRole('button', { name: /^Помню/ }).focus()
    await page.keyboard.press('Space')
    await expect(
      page.getByRole('heading', { name: second.front })
    ).toBeVisible()
    await expect(show).toBeFocused()
    await expect(show).toHaveCSS('outline-style', 'solid')
    await expect.poll(() => ratings).toEqual(['remember'])
    await page.keyboard.press('Space')
    await expect(page.getByText(second.back, { exact: true })).toBeVisible()
    await expect(hide).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(page.getByRole('button', { name: /^Не помню/ })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: 'К колодам' })).toBeFocused()
    await expect.poll(() => ratings).toEqual(['remember', 'again'])
  })
})
