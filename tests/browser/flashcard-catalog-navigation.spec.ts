import { expect, test } from '@playwright/test'

const deck = 'Колода'
const card = {
  id: 1,
  deck,
  front: 'Первый вопрос',
  back: 'Первый ответ',
  revision: 0,
  rememberSeconds: 86400,
  againSeconds: 60
}
const study = '**/api/v1/flashcards/study?*'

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
  await page.route(study, (route) => {
    const selected = new URL(route.request().url()).searchParams.has('deck')
    const counts = { total: 1, due: 1, newCount: 1 }
    return route.fulfill({
      json: {
        ...counts,
        now: new Date().toISOString(),
        decks: [{ deck, ...counts }],
        items: selected ? [card] : []
      }
    })
  })
  await page.route(/\/api\/v1\/flashcards\?/, (route) =>
    route.fulfill({ json: { items: [card] } })
  )
  await page.goto('/flashcards/')
})

test('Forward into the catalog stops shortcuts for the hidden study card', async ({
  page
}) => {
  let reviews = 0
  await page.route('**/api/v1/flashcards/*/review', (route) => {
    reviews++
    return route.fulfill({ json: { revision: 1 } })
  })
  const link = page.getByRole('link', { name: `Все карточки «${deck}»` })
  await link.click()
  await page.goBack()
  await page.getByRole('button', { name: /Начать занятие/ }).click()
  await expect(
    page.getByRole('button', { name: 'Показать ответ' })
  ).toBeVisible()
  await page.goForward()
  const heading = page.getByRole('heading', { name: 'Все карточки' })
  await expect(heading).toBeFocused()
  await heading.evaluate((element) => element.blur())
  await expect(page.locator('body')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await page.getByRole('button', { name: 'К колодам' }).click()
  await expect(link).toBeFocused()
  expect(reviews).toBe(0)
})
