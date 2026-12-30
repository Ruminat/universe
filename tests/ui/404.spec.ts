import { expect, test } from './fixture.js'

test('404 keeps a static preview if the full illustration fails', async ({
  page
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.route(
    ({ pathname }) => /\/universe-cube-[^/]+\.webp$/.test(pathname),
    (route) => route.abort()
  )
  await page.goto('/__ui/404')

  const preview = page.getByRole('img', { name: /куб/ })
  await preview.evaluate((image: HTMLImageElement) => image.decode())
  await expect(preview).toBeInViewport()
  await expect(page.locator('.cube')).toHaveAttribute('data-image', 'failed')
  const placeholder = page.locator('.cube-placeholder')
  await expect(placeholder).toHaveCSS('opacity', '1')
  expect(
    await placeholder.evaluate(
      (element) => getComputedStyle(element, '::after').animationName
    )
  ).toBe('none')
})

test('404 skips the preview when the illustration loads quickly', async ({
  page
}) => {
  const time = Date.now()
  await page.clock.install({ time })
  await page.clock.pauseAt(time + 10_000)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/__ui/404')

  await expect(page.locator('.cube-full')).toHaveCSS('opacity', '1')
  await page.clock.fastForward(500)
  await expect(page.locator('.cube-placeholder')).toHaveCSS('opacity', '0')
  await expect(page.locator('.cube[data-preview]')).toHaveCount(0)
})

for (const viewport of [
  { width: 320, height: 460 },
  { width: 320, height: 568 },
  { width: 375, height: 500 },
  { width: 375, height: 667 },
  { width: 390, height: 300 },
  { width: 390, height: 500 },
  { width: 390, height: 700 },
  { width: 390, height: 844 },
  { width: 568, height: 320 },
  { width: 667, height: 375 },
  { width: 1024, height: 360 },
  { width: 1440, height: 900 }
]) {
  test(`404 fits the ${viewport.width}×${viewport.height} viewport`, async ({
    page
  }) => {
    await page.setViewportSize(viewport)
    await page.goto('/__ui/404')
    await page.evaluate(() => document.fonts.ready)

    const scrollSize = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight
    }))
    expect(scrollSize).toEqual(viewport)
    await expect(
      page.getByRole('link', { name: 'На главную', exact: true })
    ).toBeInViewport({ ratio: 1 })
    const illustration = page.locator('.cube-full')
    await expect(illustration).toHaveCSS('opacity', '1')
    await expect(illustration).toBeInViewport({ ratio: 1 })
  })
}
