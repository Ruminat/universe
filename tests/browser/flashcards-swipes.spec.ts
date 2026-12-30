import { expect, test, type Locator } from '@playwright/test'
import {
  addSessionCookie,
  first,
  mockQueue,
  review,
  second,
  start
} from './flashcards-fixture.js'

test.beforeEach(async ({ context }) => {
  await addSessionCookie(context)
})

test('Touch swipes grade the answer and a failed request retries with the same key', async ({
  page,
  context
}) => {
  let queue = [first, second]
  await mockQueue(page, () => queue)
  const requests: { key: string | null; rating: string }[] = []
  await page.route(review, async (route) => {
    const request = route.request()
    requests.push({
      key: await request.headerValue('Idempotency-Key'),
      rating: request.postDataJSON().rating
    })
    if (requests.length === 1) await route.abort()
    else {
      queue = queue.slice(1)
      await route.fulfill({
        json: { revision: request.postDataJSON().revision + 1 }
      })
    }
  })
  await start(page)
  const touch = await context.newCDPSession(page)
  async function gesture(locator: Locator, movement?: [number, number]) {
    await expect(locator).toBeVisible()
    await locator.scrollIntoViewIfNeeded()
    const box = (await locator.boundingBox())!
    const x = Math.floor(box.x + box.width / 2)
    const y = Math.floor(box.y + box.height / 2)
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y }]
    })
    if (movement) {
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x + movement[0], y: y + movement[1] }]
      })
    }
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: []
    })
  }
  const showAnswer = page.getByRole('button', { name: /Показать ответ/ })
  const studyCard = page.locator('.flashcard')
  const controls = page.locator('.study-controls')
  await expect(showAnswer).toBeVisible()
  const panel = await controls.boundingBox()
  await gesture(showAnswer)
  await expect(page.getByText(/Свайпните/)).toBeVisible()
  expect(await controls.boundingBox()).toEqual(panel)
  await gesture(studyCard, [-115, 3])
  await expect(page.getByText(/Повторим отправку автоматически/)).toBeVisible()
  await expect(page.getByText(second.front, { exact: true })).toBeVisible()
  expect(await controls.boundingBox()).toEqual(panel)
  await expect(
    page.getByRole('button', { name: 'Повторить отправку' })
  ).toBeHidden()
  await expect.poll(() => requests.length).toBe(2)
  expect(requests[0].key).toBeTruthy()
  expect(requests[1]).toEqual(requests[0])
  expect(requests[1].rating).toBe('again')
  await showAnswer.click()
  await expect(page.getByText(second.back, { exact: true })).toBeVisible()
  await expect(page.getByText(/Свайпните/)).toBeHidden()
  await gesture(studyCard, [-15, 70])
  await expect(page.getByText(second.back, { exact: true })).toBeVisible()
  expect(requests).toHaveLength(2)
  await gesture(studyCard, [115, 3])
  await expect(
    page.getByRole('heading', { name: 'Занятие завершено' })
  ).toBeVisible()
  // The finish screen appears before the outbox sends the last review.
  await expect.poll(() => requests[2]?.rating).toBe('remember')
  expect(requests[2]?.key).not.toBe(requests[1]?.key)
})
