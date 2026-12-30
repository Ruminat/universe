import { expect, test } from '@playwright/test'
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

test('Flashcards opens by direct URL and starts empty', async ({ page }) => {
  await page.goto('/flashcards/')
  await expect(page).toHaveURL('/flashcards/')
  await expect(
    page.getByRole('heading', { name: 'Карточек пока нет' })
  ).toBeVisible()
  await page.getByRole('button', { name: 'Открыть навигацию' }).click()
  await expect(page.getByRole('link', { name: /Flashcards/ })).toHaveAttribute(
    'aria-current',
    'page'
  )
})

test('Rich cards reveal examples and fetch private back images only when shown', async ({
  page
}, testInfo) => {
  const card = {
    ...first,
    front: 'Проверка иллюстрации',
    back: 'Текст на обороте',
    accent: 'teal',
    pronunciation: '[транскрипция]',
    hint: 'Отдельная подсказка',
    examples: [
      {
        text: 'Первый пример предложения.',
        highlight: 'пример',
        translation: 'Перевод первого примера.'
      },
      { text: 'Второй пример.' }
    ],
    note: 'Пояснение <b>без разметки</b>',
    image: {
      width: 40,
      height: 25,
      alt: 'Круг на синем фоне',
      caption: 'Подпись к иллюстрации'
    }
  }
  const next = {
    ...second,
    front: 'Скрытая иллюстрация',
    back: 'А'.repeat(500),
    image: { ...card.image, alt: 'Круг на обороте', side: 'back' }
  }
  await mockQueue(page, () => [card, next])
  await page.route(review, (route) => route.fulfill({ json: { revision: 1 } }))
  let backRequests = 0
  await page.route('**/api/v1/flashcards/*/image', async (route) => {
    expect(await route.request().headerValue('X-Universe-Session')).toBeTruthy()
    if (route.request().url().endsWith('/2/image') && ++backRequests === 1) {
      await route.fulfill({ status: 503 })
      return
    }
    await route.fulfill({
      json: {
        type: 'image/png',
        base64:
          'iVBORw0KGgoAAAANSUhEUgAAACgAAAAZAgMAAAA+toT2AAAADFBMVEXcsYNFZXN3fniTjXtmB90kAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAQElEQVR4nGMIhQMGUpkFvDBmGAPDVCgzgoFBFcoMYGBghTILGBhAikFMBwYGRmKZSNqQDEOyAsliJOeQ6yEIEwCRVUgx6WiaDAAAAABJRU5ErkJggg=='
      }
    })
  })
  await start(page)
  await expect(
    page.getByRole('img', { name: card.image.alt })
  ).toHaveJSProperty('naturalWidth', 40)
  await expect(page.getByText(card.pronunciation)).toBeVisible()
  await expect(page.getByText(card.hint)).toBeHidden()
  await expect(page.getByText(card.note)).toBeHidden()
  await page.getByRole('button', { name: 'Подсказка' }).press('Enter')
  await expect(page.getByText(card.hint)).toBeVisible()
  await expect(page.getByText(card.back)).toBeHidden()
  await page.getByRole('button', { name: /Показать ответ/ }).press('Space')
  await expect(page.getByText(card.note)).toBeVisible()
  await expect(page.locator('.flashcard mark')).toHaveText('пример')
  await expect(page.getByText(card.examples[0].translation!)).toBeVisible()
  await expect(page.getByText(card.examples[1].text)).toBeVisible()
  expect(backRequests).toBe(0)
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await page.screenshot({
      path: testInfo.outputPath(`cards-${width}.png`),
      scale: 'css',
      fullPage: true
    })
  }
  await page.setViewportSize({ width: 320, height: 700 })
  await page.getByRole('button', { name: /^Помню/ }).click()
  await expect(page.getByText(next.front, { exact: true })).toBeVisible()
  expect(backRequests).toBe(0)
  await page.getByRole('button', { name: /Показать ответ/ }).click()
  await page.locator('.flashcard-image').scrollIntoViewIfNeeded()
  await expect(page.getByText(next.image.alt)).toBeVisible()
  await page
    .getByRole('button', { name: 'Загрузить изображение ещё раз' })
    .click()
  await expect(
    page.getByRole('img', { name: next.image.alt })
  ).toHaveJSProperty('naturalWidth', 40)
  expect(backRequests).toBe(2)
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(320)
})
