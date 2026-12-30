import { expect, test, type Page } from '@playwright/test'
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

async function checkControls(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(page.viewportSize()!.width)
  const buttons = page
    .getByRole('group', { name: 'Действия с карточкой' })
    .getByRole('button')
  await expect(buttons).toHaveCount(3)
  for (const button of await buttons.all()) {
    await expect(button).toBeInViewport({ ratio: 1 })
    expect(
      await button.evaluate((node) => node.scrollWidth <= node.clientWidth)
    ).toBe(true)
  }
}

test('A word with a hint, translation and example fits a short phone screen', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const card = {
    ...first,
    front: 'serendipity',
    pronunciation: '/ˌserənˈdɪpəti/',
    hint: 'Случайная находка',
    back: 'счастливая случайность',
    examples: [
      {
        text: 'We met by pure serendipity.',
        translation: 'Мы встретились по чистой случайности.'
      }
    ]
  }
  await mockQueue(page, () => [card])
  await start(page)
  await page.getByRole('button', { name: 'Подсказка' }).tap()
  await expect(page.getByText(card.hint)).toBeInViewport({ ratio: 1 })
  await checkControls(page)
  await page.getByRole('heading', { name: card.front }).tap()
  await expect(page.getByText(card.examples[0].translation)).toBeVisible()
  await checkControls(page)
  const article = page.getByRole('article')
  await expect(article).toBeInViewport({ ratio: 1 })
  const box = (await article.boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(
    (await page.locator('.study-controls').boundingBox())!.y
  )
  expect(await page.evaluate(() => scrollY)).toBe(0)
})

test('Long questions and answers keep grading and undo within reach', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 667 })
  const long = {
    ...second,
    front: 'Как объяснить это предложение?\n'.repeat(18),
    hint: 'Посмотрите на последнюю строку',
    back: 'Ответ\n' + 'Б'.repeat(1200)
  }
  await mockQueue(page, () => [first, long])
  await page.route(review, (route) => route.fulfill({ json: { revision: 1 } }))
  await start(page)
  await page.getByRole('button', { name: /^Помню/ }).tap()
  const undo = page.getByRole('button', { name: 'Отменить оценку' })
  await expect(undo).toBeInViewport({ ratio: 1 })
  await page.getByRole('button', { name: 'Подсказка' }).tap()
  await expect(page.getByText(long.hint)).toBeInViewport({ ratio: 1 })
  await page.getByRole('button', { name: 'Показать ответ' }).tap()
  const answer = page.locator('.flashcard-answer p')
  await expect(answer).toBeInViewport()
  const top = (await answer.boundingBox())!.y
  const nav = (await page.locator('.nav').boundingBox())!
  expect(top).toBeGreaterThanOrEqual(nav.y + nav.height)
  expect(top + 24).toBeLessThan(
    (await page.locator('.study-controls').boundingBox())!.y
  )
  await checkControls(page)
  await expect(undo).toBeInViewport({ ratio: 1 })
})

test('Landscape import keeps the input and actions visible together', async ({
  page
}) => {
  await page.setViewportSize({ width: 667, height: 375 })
  await mockQueue(page, () => [first])
  await page.goto('/flashcards/')
  await page.getByRole('button', { name: 'Импорт из ИИ' }).tap()
  const dialog = page.getByRole('dialog')
  const input = dialog.getByLabel('Ответ ИИ (JSON)')
  await input.fill(
    JSON.stringify([{ deck: 'Испанский', front: 'hola', back: 'привет' }])
  )
  const submit = dialog.getByRole('button', { name: 'Создать карточки' })
  await expect(submit).toBeEnabled()
  await expect(input).toBeInViewport({ ratio: 1 })
  await expect(submit).toBeInViewport({ ratio: 1 })
  const field = (await input.boundingBox())!
  expect(field.y + field.height).toBeLessThanOrEqual(
    (await submit.boundingBox())!.y
  )
})

test('The deletion notice leaves the next card controls accessible', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 667 })
  const next = { ...second, front: 'Длинный вопрос.\n'.repeat(25) }
  await mockQueue(page, () => [first, next])
  await page.route('**/api/v1/flashcards/1', (route) =>
    route.fulfill({ status: 204 })
  )
  await start(page)
  await page.getByRole('button', { name: 'Удалить карточку' }).tap()
  await page.getByRole('button', { name: 'Удалить', exact: true }).tap()
  await expect(
    page.getByRole('heading', { name: /Длинный вопрос/ })
  ).toBeVisible()
  const toast = page.getByRole('region', { name: 'Уведомления' })
  await expect(toast).toContainText('Карточка удалена')
  const notice = (await toast.boundingBox())!
  const controls = (await page.locator('.study-controls').boundingBox())!
  expect(
    notice.y + notice.height <= controls.y ||
      notice.y >= controls.y + controls.height
  ).toBe(true)
})
