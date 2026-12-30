import { expect, test } from './fixture.js'

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(['clipboard-write'])
  await page.goto('/__ui/vault-editors')
  await page.getByRole('button', { name: 'Пример, полей: 2' }).click()
})

test('Галочка переходит к последней кнопке и исчезает без анимации при reduced motion', async ({
  page
}) => {
  const copied = page.locator('button[data-copied]')
  for (const name of [
    'Скопировать',
    'Скопировать: Первое',
    'Скопировать: Второе'
  ]) {
    await page.getByRole('button', { name, exact: true }).click()
    await expect(copied).toHaveAccessibleName(name)
    await expect(copied.locator('.copy-icon')).toHaveCSS('opacity', '0')
    await expect(copied.locator('.copy-check')).toHaveCSS('opacity', '1')
    await expect(copied.locator('.copy-check')).toHaveCSS(
      'transition-duration',
      '0s'
    )
  }
  await expect(copied).toHaveCount(0)
})

test('Запоздалое копирование и ошибка не возвращают галочку', async ({
  page
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => {
    navigator.clipboard.writeText = (text) => {
      if (text === 'А')
        return new Promise<void>((resolve) => {
          window.addEventListener('finish-copy', () => resolve(), {
            once: true
          })
        })
      if (text === 'Б') return Promise.resolve()
      return Promise.reject(new Error('Копирование недоступно'))
    }
  })
  const copied = page.locator('button[data-copied]')
  await page.getByRole('button', { name: 'Скопировать: Первое' }).click()
  await expect(copied).toHaveCount(0)
  await page.getByRole('button', { name: 'Скопировать: Второе' }).click()
  await expect(copied).toHaveAccessibleName('Скопировать: Второе')
  await expect(copied.locator('.copy-check')).not.toHaveCSS(
    'transition-duration',
    '0s'
  )
  await page.evaluate(() => window.dispatchEvent(new Event('finish-copy')))
  await expect(copied.locator('.copy-check')).toHaveCSS('opacity', '1')
  await expect(copied).toHaveAccessibleName('Скопировать: Второе')
  await page.getByRole('button', { name: 'Скопировать', exact: true }).click()
  await expect(copied).toHaveCount(0)
})

test.describe('Указатель с hover', () => {
  test.use({
    isMobile: false,
    hasTouch: false,
    viewport: { width: 1280, height: 900 }
  })

  test('Галочка остаётся видимой 1,5 секунды после ухода со строки', async ({
    page
  }) => {
    expect(
      await page.evaluate(() => matchMedia('(hover: hover)').matches)
    ).toBe(true)
    const button = page.getByRole('button', { name: 'Скопировать: Первое' })
    const actions = button.locator('..')
    const other = page.getByRole('button', { name: 'Скопировать: Второе' })
    await button.locator('xpath=ancestor::li[1]').hover()
    const now = new Date()
    await page.clock.install({ time: now })
    await page.clock.pauseAt(now.getTime() + 1000)
    await button.click()
    await expect(button).toHaveAttribute('data-copied')
    await other.locator('xpath=ancestor::li[1]').hover()
    await other.focus()
    await page.clock.fastForward(1499)
    await expect(button.locator('.copy-check')).toHaveCSS('opacity', '1')
    await expect(actions).toHaveCSS('opacity', '1')
    await page.clock.fastForward(1)
    await expect(button).not.toHaveAttribute('data-copied')
    await expect(actions).toHaveCSS('opacity', '0')
  })
})
