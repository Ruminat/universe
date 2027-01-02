import { expect, test } from './fixture.js'

for (const width of [320, 390]) {
  test(`первое занятие и возврат на следующий день при ${width}px`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height: 720 })
    await page.goto('/__ui/flashcards-rewards')
    await expect(page.getByText('Один ответ — и день засчитан.')).toBeVisible()
    await page.getByRole('button', { name: 'Заниматься' }).click()
    const again = page.getByRole('button', { name: 'Не помню' })
    await again.click()
    await expect(
      page.getByText('Сегодня засчитано · 1 день подряд')
    ).toBeVisible()
    await again.click()
    await again.click()
    await expect(page.getByText('Первое занятие в дневнике')).toBeVisible()
    await expect(page.getByText('Вы дошли до конца!')).toBeVisible()
    await expect(page.getByText('0 из 3')).toBeVisible()
    await expect(page.locator('.study-finish-heart')).toHaveCount(0)
    await expect(page.getByText('0%')).toBeHidden()
    await page.getByText('Подробности занятия').click()
    await expect(page.getByText('0%')).toBeVisible()
    await expect(page.getByText('Завтра вернутся 12 карточек')).toBeVisible()
    await page.getByRole('button', { name: 'К колодам' }).click()
    await page.getByRole('button', { name: 'День 2' }).click()
    await expect(
      page.getByText('Один ответ — и огонёк загорится снова.')
    ).toBeVisible()
    await page.getByRole('button', { name: 'После пропуска' }).click()
    await page.getByText('История', { exact: true }).click()
    await expect(page.getByText('7 дней подряд', { exact: true })).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width)
  })
}

test('синхронизация обновляет финал и сохраняет доступ к действиям', async ({
  page
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/__ui/flashcards-rewards')
  await page.getByRole('button', { name: 'Офлайн', exact: true }).click()
  await page.getByRole('button', { name: 'Заниматься' }).click()
  const remember = page.getByRole('button', { name: 'Помню', exact: true })
  for (let answer = 0; answer < 3; answer++) await remember.click()
  await expect(page.getByText('Вот это раунд!')).toBeVisible()
  const heart = page.locator('.study-finish-heart').first()
  await expect(heart).toHaveCSS('animation-name', 'study-heart-float')
  await expect(heart).toHaveCSS('animation-iteration-count', '1')
  const decks = page.getByRole('button', { name: 'К колодам' })
  const pending = await decks.boundingBox()
  await expect(
    page.getByText('Ответы на устройстве · уточним после синхронизации')
  ).toBeVisible()
  await page.getByRole('button', { name: 'Имитировать синхронизацию' }).click()
  await expect(
    page.getByText('Сегодня засчитано · 7 дней подряд')
  ).toBeVisible()
  expect(await decks.boundingBox()).toEqual(pending)
  await page.getByRole('button', { name: 'Отменить оценку' }).click()
  await expect(page.getByText('3 из 3')).toBeVisible()
})

test('финал доступен с клавиатуры на низком экране при увеличении текста', async ({
  page
}) => {
  await page.setViewportSize({ width: 844, height: 390 })
  await page.goto('/__ui/flashcards-rewards')
  await page.addStyleTag({
    content:
      '.study-finish :is(p, h3, dt, dd, button, summary) { font-size: 200% !important; }'
  })
  await page.getByRole('button', { name: 'Заниматься' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Итальянский' })).toBeFocused()
  await page.keyboard.press('Tab')
  const again = page.getByRole('button', { name: 'Не помню' })
  await expect(again).toBeFocused()
  for (let answer = 0; answer < 3; answer++) await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'К колодам' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(
    page.getByRole('button', { name: 'Отменить оценку' })
  ).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('3 из 3')).toBeVisible()
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(844)
})

test('календарь показывает дни при наведении и с клавиатуры', async ({
  page
}) => {
  await page.goto('/__ui/flashcards-rewards')
  await page.getByRole('button', { name: 'После пропуска' }).click()
  const grid = page.getByRole('list', { name: 'Дни месяца' })
  const detail = page.locator('.flashcard-month__detail')
  await expect(detail).toHaveText(/дней с занятиями/)

  await grid.getByRole('button', { name: /, 7 июня/ }).hover()
  await expect(detail).toHaveText('7 июня · 3 карточки')
  await expect(detail.locator('svg')).toBeVisible()
  await page.mouse.move(0, 0)
  await expect(detail).not.toContainText('7 июня')

  await grid.getByRole('button', { name: /^Сегодня/ }).focus()
  await page.keyboard.press('ArrowLeft')
  await expect(grid.getByRole('button', { name: /, 8 июня/ })).toBeFocused()
  await expect(detail).toHaveText('8 июня · пропуск')
  await page.keyboard.press('ArrowUp')
  await expect(detail).toContainText('1 июня')
  await page.keyboard.press('Tab')
  await expect(detail).not.toContainText('1 июня')
})

for (const width of [320, 390, 1024]) {
  test(`подпись дня и история занимают разные строки при ${width}px`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/__ui/flashcards-rewards')
    if (width === 1024) {
      await page.addStyleTag({
        content: '.rewards-stand { width: 800px; max-width: 100%; }'
      })
    }
    await page.getByRole('button', { name: 'Месяцы', exact: true }).click()
    const diary = page.getByRole('region', { name: 'Дневник занятий' })
    const calendar = diary.getByRole('list', { name: 'Дни месяца' })
    const history = diary.getByText('История', { exact: true })
    const caption = diary.locator('.flashcard-month__detail')
    await history.click()
    const before = await history.boundingBox()
    await calendar.getByRole('button', { name: /^Сегодня/ }).focus()
    await expect(caption).toContainText('24 июня')
    expect(await history.boundingBox()).toEqual(before)
    expect(
      await diary.evaluate((element) => element.scrollWidth)
    ).toBeLessThanOrEqual(
      await diary.evaluate((element) => element.clientWidth)
    )
    const grid = (await calendar.boundingBox())!
    const label = (await caption.boundingBox())!
    expect(grid.width).toBeGreaterThanOrEqual(182)
    expect(grid.width).toBeLessThanOrEqual(240)
    expect(label.y).toBeGreaterThanOrEqual(grid.y + grid.height)
    expect(before?.y).toBeGreaterThanOrEqual(label.y + label.height)
    const streak = (await diary.locator('.flashcard-streak').boundingBox())!
    if (width === 1024) {
      expect(grid.x).toBeGreaterThan(streak.x + streak.width)
    } else {
      expect(grid.y).toBeGreaterThan(streak.y + streak.height)
    }
  })
}

test('касание точки показывает день', async ({ page }) => {
  await page.goto('/__ui/flashcards-rewards')
  await page.getByRole('button', { name: 'Неделя', exact: true }).click()
  const day = page.getByRole('button', { name: /, 5 июня/ })
  const box = await day.boundingBox()
  expect(box?.width).toBeGreaterThanOrEqual(24)
  expect(box?.height).toBeGreaterThanOrEqual(32)
  await day.tap()
  await expect(page.locator('.flashcard-month__detail')).toContainText('5 июня')
})

test('месяцы листаются от начала дневника до текущего', async ({ page }) => {
  await page.goto('/__ui/flashcards-rewards')
  await page.getByRole('button', { name: 'Месяцы', exact: true }).click()
  const previous = page.getByRole('button', { name: 'Предыдущий месяц' })
  const next = page.getByRole('button', { name: 'Следующий месяц' })
  await expect(next).toHaveAttribute('aria-disabled', 'true')
  for (const [name, summary] of [
    ['май', '29 дней с занятиями'],
    ['апрель', '29 дней с занятиями'],
    ['март', '14 дней с занятиями']
  ] as const) {
    await previous.click()
    await expect(page.getByText(name, { exact: true })).toBeVisible()
    await expect(page.getByText(summary)).toBeVisible()
  }
  await expect(previous).toHaveAttribute('aria-disabled', 'true')
  await next.click()
  await expect(page.getByText('апрель', { exact: true })).toBeVisible()
})
