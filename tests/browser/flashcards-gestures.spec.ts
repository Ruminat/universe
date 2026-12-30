import { expect, test, type Page } from '@playwright/test'

test.use({ reducedMotion: 'no-preference' })

test.beforeEach(async ({ page, context }) => {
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
  const deck = 'Жесты'
  let cards = Array.from({ length: 4 }, (_, index) => ({
    id: index + 1,
    deck,
    revision: 0,
    front: 'Вопрос ' + (index + 1),
    back:
      index === 0
        ? 'Длинный ответ\n' + 'Пример использования карточки.\n'.repeat(16)
        : 'Ответ ' + (index + 1),
    rememberSeconds: 86400,
    againSeconds: 60
  }))
  await page.route('**/api/v1/flashcards/study?*', (route) => {
    const counts = { total: 4, due: cards.length, newCount: cards.length }
    return route.fulfill({
      json: {
        ...counts,
        now: new Date().toISOString(),
        decks: [{ ...counts, deck }],
        items: new URL(route.request().url()).searchParams.has('deck')
          ? cards
          : []
      }
    })
  })
  await page.route('**/api/v1/flashcards/*/review', (route) => {
    const path = new URL(route.request().url()).pathname
    const id = Number(path.split('/').at(-2))
    cards = cards.filter((card) => card.id !== id)
    return route.fulfill({ json: { revision: 1 } })
  })
  await page.goto('/flashcards/')
  await page.getByRole('button', { name: /Начать занятие/ }).click()
  await expect(page.getByText('Вопрос 1', { exact: true })).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Показать ответ' })
  ).toBeFocused()
})

async function touch(page: Page) {
  const session = await page.context().newCDPSession(page)
  const box = (await page.locator('.flashcard').boundingBox())!
  const x = Math.round(box.x + box.width / 2)
  const y = Math.round(box.y + box.height / 2)
  return async (
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    dx = 0,
    dy = 0
  ) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints:
        type === 'touchEnd' || type === 'touchCancel'
          ? []
          : [{ x: x + dx, y: y + dy }]
    })
}

test('Swipes continue from the hand, clicks and keys work during the fade', async ({
  page,
  context
}) => {
  await context.setOffline(true)
  // Pause exits at the release frame for deterministic geometry checks.
  await page.evaluate(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args)
      if (this.closest('.study-flight')) {
        animation.pause()
        animation.currentTime = 0
      }
      return animation
    }
  })
  const card = page.locator('.flashcard')
  const reveal = page.getByRole('button', { name: 'Показать ответ' })
  const send = await touch(page)
  await send('touchStart')
  await send('touchMove', 110, -40)
  await expect(card).toHaveAttribute('data-direction', 'right')
  const drag = await card.evaluate((node) => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(node).transform)
    return {
      x: matrix.e,
      y: matrix.f,
      tilt: matrix.b,
      left: node.getBoundingClientRect().left
    }
  })
  expect(drag.x).toBeCloseTo(110, 0)
  expect(drag.y).toBeLessThan(-10)
  expect(drag.tilt).toBeGreaterThan(0.04)
  await send('touchEnd')
  await expect(card.getByText('Вопрос 2')).toBeVisible()
  await expect(reveal).toBeFocused()
  const exits = page.locator('.study-flight[inert][aria-hidden="true"] article')
  const first = exits.first()
  // Moving the card into a fixed layer can change subpixel layout in Chromium.
  const releaseLeft = await first.evaluate(
    (node) => node.getBoundingClientRect().left
  )
  expect(Math.abs(releaseLeft - drag.left)).toBeLessThan(1)
  const ratingColor = (rating: string) =>
    page
      .locator(`[data-rating="${rating}"]`)
      .evaluate((button) => getComputedStyle(button).color)
  await expect(first).toHaveCSS(
    'border-top-color',
    await ratingColor('remember')
  )
  await page.keyboard.press('ArrowLeft')
  await expect(card.getByText('Вопрос 3')).toBeVisible()
  await expect(reveal).toBeFocused()
  await page.getByRole('button', { name: /^Помню/ }).click()
  await expect(card.getByText('Вопрос 4')).toBeVisible()
  await expect(reveal).toBeFocused()
  await expect(exits).toHaveCount(3)
  await expect(exits.nth(1)).toHaveCSS(
    'border-top-color',
    await ratingColor('again')
  )
  await expect(exits.locator('[id]')).toHaveCount(0)
  for (const [index, sign] of [1, -1, 1].entries()) {
    const frame = await exits.nth(index).evaluate((node) => {
      const animation = node.getAnimations()[0]
      const duration = Number(animation.effect!.getTiming().duration)
      animation.currentTime = duration / 2
      const style = getComputedStyle(node)
      return {
        duration,
        offset: parseFloat(style.translate),
        opacity: Number(style.opacity)
      }
    })
    expect(frame.duration).toBeLessThan(300)
    expect(frame.offset * sign).toBeGreaterThan(40)
    expect(frame.opacity).toBeGreaterThan(0)
    expect(frame.opacity).toBeLessThan(1)
  }
  await exits.evaluateAll((nodes) =>
    nodes.forEach((node) => node.getAnimations()[0].finish())
  )
  await expect(exits).toHaveCount(0)
})

test('A cancelled swipe, a short drag and a vertical pan leave the card in place', async ({
  page
}) => {
  const card = page.locator('.flashcard')
  const send = await touch(page)
  await send('touchStart')
  await send('touchMove', -115, 25)
  await expect(card).toHaveAttribute('data-direction', 'left')
  await send('touchCancel')
  await expect(card).toHaveCSS('transform', 'none')
  await expect(card).not.toHaveAttribute('data-direction')
  await send('touchStart')
  await send('touchMove', 45, 4)
  await send('touchEnd')
  await expect(card).toHaveCSS('transform', 'none')
  await card.evaluate((node) => {
    node.style.minHeight = '150vh'
  })
  await send('touchStart')
  await send('touchMove', 5, -100)
  await send('touchEnd')
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(20)
  await expect(card.getByText('Вопрос 1')).toBeVisible()
  await expect(
    page.getByRole('button', { name: /Отменить оценку/ })
  ).toHaveCount(0)
})
