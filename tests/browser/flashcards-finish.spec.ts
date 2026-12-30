import { expect, test, type Page } from '@playwright/test'

const deck = 'Финал'

async function start(page: Page, total: number) {
  await page.context().addCookies([
    {
      name: '__Host-universe',
      value: 'universe-browser-fixture-session',
      url: 'https://localhost:14321',
      secure: true,
      httpOnly: true,
      sameSite: 'Strict'
    }
  ])
  let items = Array.from({ length: total }, (_, index) => ({
    id: index + 1,
    deck,
    revision: 0,
    front: `Вопрос ${index + 1}`,
    back: `Ответ ${index + 1}`,
    rememberSeconds: 86400,
    againSeconds: 60
  }))
  await page.route('**/api/v1/flashcards/study?*', (route) => {
    const counts = { total, due: items.length, newCount: items.length }
    const selected = new URL(route.request().url()).searchParams.has('deck')
    return route.fulfill({
      json: {
        ...counts,
        now: new Date().toISOString(),
        decks: [{ ...counts, deck }],
        items: selected ? items : []
      }
    })
  })
  await page.route('**/api/v1/flashcards/*/review', (route) => {
    const id = Number(new URL(route.request().url()).pathname.split('/').at(-2))
    items = items.filter((item) => item.id !== id)
    return route.fulfill({ json: { revision: 1 } })
  })
  await page.route('**/api/v1/flashcards/reviews', (route) => {
    const reviews: { key: string; id: number }[] = route
      .request()
      .postDataJSON().reviews
    items = items.filter((item) => !reviews.some(({ id }) => item.id === id))
    return route.fulfill({
      json: reviews.map(({ key }) => ({ key, status: 'saved', revision: 1 }))
    })
  })
  await page.goto('/flashcards/')
  await page.getByRole('button', { name: /Начать занятие/ }).click()
}

async function answer(page: Page, id: number, key: 'ArrowLeft' | 'ArrowRight') {
  await expect(
    page.locator('.flashcard').getByText(`Вопрос ${id}`)
  ).toBeVisible()
  await page.keyboard.press(key)
}

test('A streak grows with remembered cards and follows undo', async ({
  page
}) => {
  await start(page, 5)
  const cheer = page.locator('.study-cheer')
  for (const id of [1, 2, 3]) await answer(page, id, 'ArrowRight')
  await expect(cheer).toHaveText('Серия · 3')
  await page.getByRole('button', { name: 'Отменить оценку' }).click()
  await expect(cheer).toHaveCount(0)
  await expect(page.getByRole('progressbar')).toHaveJSProperty('value', 2)
})

test('Finishing a session celebrates, shows its results and cleans up', async ({
  page
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await start(page, 6)
  await answer(page, 1, 'ArrowLeft')
  for (const id of [2, 3, 4, 5]) await answer(page, id, 'ArrowRight')
  await expect(page.locator('.study-cheer')).toHaveText('Серия · 4')
  await page.screenshot({ path: testInfo.outputPath('streak.png') })
  await answer(page, 6, 'ArrowRight')

  const confetti = page.locator('.study-confetti')
  await expect(page.getByRole('button', { name: 'К колодам' })).toBeFocused()
  await expect(confetti).toHaveCount(1)
  await expect(confetti).toHaveCSS('pointer-events', 'none')
  await page.screenshot({ path: testInfo.outputPath('finish.png') })
  await expect(page.locator('.study-finish-stats')).toHaveText(
    'Помню83%Лучшая серия5'
  )
  await expect(confetti).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('finish-rest.png') })
})
