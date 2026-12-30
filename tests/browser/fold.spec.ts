import { expect, test } from '@playwright/test'
import { setSessionCookie } from './login-fixture.js'
import { summaryEndpoint } from './summary-fixture.js'

test.use({
  reducedMotion: 'no-preference',
  viewport: { width: 390, height: 560 }
})

test.beforeEach(async ({ page, context }) => {
  await setSessionCookie(context, 'universe-browser-fixture-session')
  const meta = {
    id: 'guide',
    title: 'Справочник',
    sortOrder: 0,
    revision: 1,
    updatedAt: 1
  }
  await page.route(summaryEndpoint, (route) =>
    route.fulfill({
      json: {
        version: 'guide-1',
        kinds: {},
        navigation: { sections: [], pages: [meta] }
      }
    })
  )
  await page.route('**/api/state', (route) =>
    route.fulfill({
      json:
        route.request().method() === 'PATCH'
          ? route.request().postDataJSON()
          : {}
    })
  )
  await page.route('**/api/v1/pages/guide', (route) =>
    route.fulfill({
      json: {
        ...meta,
        content: [
          '# Справочник',
          '## Начало',
          '## Список',
          '### Детали',
          ...Array.from({ length: 40 }, (_, i) => '- Пункт ' + i),
          '# Ещё',
          '## Конец'
        ].join('\n')
      }
    })
  )
  await page.goto('/')
  await expect(page.locator('[data-space-page="guide"]')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
})

test('Nested cards settle immediately and keep the tapped header in place', async ({
  page
}) => {
  await expect(page.locator('[data-space-page] h2')).toHaveText([
    'Справочник',
    'Ещё'
  ])
  await page.getByRole('button', { name: 'Список', exact: true }).tap()
  const head = page.getByRole('button', { name: 'Детали', exact: true })
  const end = page.getByRole('button', { name: 'Конец', exact: true })
  const initial = await head.boundingBox()
  const closed = await end.boundingBox()
  await head.tap()
  await expect(head).toHaveAttribute('aria-expanded', 'true')
  const expanded = await end.boundingBox()
  const last = await page.getByText('Пункт 39').boundingBox()
  expect(expanded!.y).toBeGreaterThan(last!.y + last!.height)
  // Кроме поворота стрелок, содержимое появляется без анимаций: ни у раскрытого блока, ни у родителя
  expect(
    await page
      .locator('.fold-body')
      .evaluateAll(
        (bodies) =>
          bodies
            .flatMap((el) => el.getAnimations({ subtree: true }))
            .filter(
              (a) =>
                !(a.effect as KeyframeEffect | null)?.target?.closest('.chev')
            ).length
      )
  ).toBe(0)
  await head.evaluate(async (el) => {
    await Promise.allSettled(
      el.getAnimations({ subtree: true }).map((a) => a.finished)
    )
  })
  expect(await head.boundingBox()).toEqual(initial)
  expect(await end.boundingBox()).toEqual(expanded)
  await head.press('Space')
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  expect(await head.boundingBox()).toEqual(initial)
  expect(await end.boundingBox()).toEqual(closed)
  await expect(page.getByText('Пункт 39')).toBeHidden()
  await expect(head).toBeFocused()
})

test('An explicit search jump still reveals and scrolls to a nested item', async ({
  page
}) => {
  const id = await page.locator('.fold-l2').getAttribute('data-fold')
  await page.evaluate((fold) => {
    location.hash = '#find=' + encodeURIComponent(fold!) + '/39'
  }, id)
  await expect(page.getByText('Пункт 39')).toBeInViewport()
})
