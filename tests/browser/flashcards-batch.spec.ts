import { expect, test } from '@playwright/test'
import { deferred } from './deferred.js'
import {
  addSessionCookie,
  first,
  mockQueue,
  review,
  second,
  start
} from './flashcards-fixture.js'

test('Fast answers behind an in-flight save sync together without a counter', async ({
  page,
  context
}) => {
  await addSessionCookie(context)
  const third = { ...first, id: 3, front: 'Третий вопрос' }
  const items = [first, second, third]
  await mockQueue(page, () => items)
  const held = deferred()
  let single = 0
  await page.route(review, async (route) => {
    single++
    await held.promise
    items.shift()
    await route.fulfill({ json: { revision: 1 } })
  })
  const batch = '**/api/v1/flashcards/reviews'
  await page.route(batch, async (route) => {
    const reviews: { key: string; revision: number }[] = route
      .request()
      .postDataJSON().reviews
    items.splice(0, 2)
    await route.fulfill({
      json: reviews.map(({ key, revision }) => ({
        key,
        status: 'saved',
        revision: revision + 1
      }))
    })
  })
  await start(page)
  await expect(page.getByRole('heading', { name: first.front })).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Показать ответ' })
  ).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => single).toBe(1)
  await expect(page.getByRole('heading', { name: second.front })).toBeVisible()
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByRole('heading', { name: third.front })).toBeVisible()
  await expect(page.locator('.study-sync')).toHaveCount(0)
  await page.keyboard.press('ArrowRight')
  await expect(page.getByText('Занятие завершено')).toBeVisible()
  await expect(page.locator('.study-sync')).toHaveCount(0)
  const sending = page.waitForRequest(batch)
  held.resolve()
  const request = await sending
  expect(await request.headerValue('X-Universe-Session')).toBeTruthy()
  expect(request.postDataJSON().reviews).toEqual([
    { key: expect.any(String), id: 2, revision: 3, rating: 'again' },
    { key: expect.any(String), id: 3, revision: 0, rating: 'remember' }
  ])
  await page.getByText('Подробности занятия').click()
  await expect(page.getByText(/Следующее повторение/)).toBeVisible()
  expect(single).toBe(1)
})
