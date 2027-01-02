import { expect, test } from '@playwright/test'
import { deferred } from './deferred.js'
import { origin, setSessionCookie } from './login-fixture.js'

test('Settings identify the signed-in account and switching accounts preserves a forbidden deep link', async ({
  page,
  context
}) => {
  const destination = '/?from=mail#find=space.onboarding'
  await page.route('**/api/state', (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({ json: route.request().postDataJSON() })
      : route.continue()
  )
  await setSessionCookie(context, 'universe-browser-other-session')
  await page.route('**/api/v1/content-summary', (route) =>
    route.fulfill({ status: 403 })
  )
  await page.goto(destination)
  await page.getByRole('button', { name: 'Настройки аккаунта' }).click()
  const panel = page.getByRole('dialog', { name: 'Настройки' })
  await expect(panel.locator('#account-email')).toHaveText(
    'second@example.invalid'
  )
  await expect(page).toHaveURL(origin + destination)
  await page.route('**/api/login/logout', async (route) => {
    await context.clearCookies()
    await route.fulfill({ status: 200 })
  })
  await page.getByRole('button', { name: 'Выйти на этом устройстве' }).click()
  await page.unroute('**/api/v1/content-summary')
  await page.route('**/api/login/request', (route) =>
    route.fulfill({ json: { challenge: 'owner-delivery' } })
  )
  await page.route('**/api/login/verify', async (route) => {
    await setSessionCookie(context, 'universe-browser-fixture-session')
    await route.fulfill({ json: { ok: true } })
  })
  await page
    .getByLabel('Почта', { exact: true })
    .fill('browser@example.invalid')
  await page.getByRole('button', { name: 'Получить код' }).click()
  await page.getByLabel('Код из письма').fill('000123')
  await expect(page).toHaveURL(origin + destination)
  await expect(page.locator('[data-universe-content]')).toHaveAttribute(
    'data-content-state',
    'ready'
  )
  await expect(page.locator('[data-fold="space.onboarding"]')).toHaveAttribute(
    'data-open',
    'true'
  )
})

for (const width of [390]) {
  test.describe(`Settings at ${width}px`, () => {
    test.use({
      viewport: { width, height: 560 },
      isMobile: width === 390,
      hasTouch: width === 390
    })
    test('Settings slide over the section and keep focus and scroll inside', async ({
      page,
      context
    }) => {
      await setSessionCookie(context, 'universe-browser-fixture-session')
      await page.route('**/api/state', (route) =>
        route.fulfill({ json: { 'space.onboarding': true } })
      )
      const grants = [
        { id: 'grant-a', expiresAt: 2_500_000_000 },
        { id: 'grant-b', scope: 'manage:universe' },
        { id: 'grant-c', expiresAt: 2_600_000_000 },
        { id: 'grant-d', expiresAt: 2_700_000_000 }
      ]
      await page.route('**/api/v1/oauth/connections', (route) => {
        if (route.request().method() === 'DELETE') grants.length = 0
        return route.fulfill({ json: grants })
      })
      const destination = '/?from=drawer#section'
      await page.goto(destination)
      await expect(page.locator('[data-universe-content]')).toHaveAttribute(
        'data-content-state',
        'ready'
      )
      const card = await page
        .locator('[data-fold="space.onboarding"]')
        .elementHandle()
      const entries = await page.evaluate(() => history.length)
      const gear = page.getByRole('button', { name: 'Настройки', exact: true })
      const panel = page.getByRole('dialog', { name: 'Настройки' })
      const close = panel.getByRole('button', { name: 'Закрыть настройки' })
      await page.evaluate(() =>
        window.scrollTo({ top: 200, behavior: 'instant' })
      )
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(200)
      await gear.focus()
      await gear.press('Enter')
      await expect(close).toBeFocused()
      await expect(page).toHaveTitle('Universe')
      await expect(page).toHaveURL(origin + destination)
      const box = (await panel.boundingBox())!
      if (width === 390) {
        expect(box.x).toBe(0)
        expect(box.y).toBeGreaterThan(0)
        expect(box.width).toBe(width)
        expect(box.y + box.height).toBeCloseTo(560, 0)
      } else {
        expect(box.x).toBeGreaterThan(0)
        expect(box.y).toBe(0)
        expect(box.height).toBe(560)
        expect(box.x + box.width).toBeCloseTo(width, 0)
      }
      const last = panel.getByRole('button', {
        name: 'Отключить все подключения MCP'
      })
      await expect(last).toBeVisible()
      await page.keyboard.press('Shift+Tab')
      await expect(last).toBeFocused()
      await expect
        .poll(() =>
          panel.locator('.settings-content').evaluate((el) => el.scrollTop)
        )
        .toBeGreaterThan(0)
      await expect(close).toBeInViewport()
      await page.keyboard.press('Tab')
      await expect(close).toBeFocused()
      if (width === 390) {
        await last.click()
        await expect(panel.locator('#codex-status')).toHaveText(
          'Нет активных подключений.'
        )
        await expect(
          panel.getByRole('heading', { name: 'Доступ MCP-клиентов' })
        ).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(close).toBeFocused()
      }
      await page.keyboard.press('Control+k')
      await expect(
        page.getByRole('dialog', { name: 'Поиск по сайту' })
      ).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(gear).toBeFocused()
      await expect(panel).toBeHidden()
      await expect(page).toHaveURL(origin + destination)
      expect(await page.evaluate(() => [scrollY, history.length])).toEqual([
        200,
        entries
      ])
      expect(await card!.evaluate((el) => el.isConnected)).toBe(true)
    })
  })
}

test('Settings show pending actions and recover when a logout response is lost', async ({
  page,
  context
}) => {
  await setSessionCookie(context, 'universe-browser-fixture-session')
  const invite = deferred()
  const connections = deferred()
  let connectionRequests = 0
  await page.route('**/api/v1/oauth/connections', async (route) => {
    connectionRequests++
    if (connectionRequests === 1) {
      await connections.promise
      return route.fulfill({ status: 503 })
    }
    return route.fulfill({
      json: [{ id: 'example-grant', expiresAt: 2_500_000_000 }]
    })
  })
  await page.route('**/api/login/invite', async (route) => {
    await invite.promise
    await route.fulfill({ json: { expires: Date.now() + 60_000 } })
  })
  await page.goto('/login')
  const logout = page.locator('#logout')
  try {
    await page.locator('#invite-email').fill('guest@example.invalid')
    await page.getByRole('button', { name: 'Разрешить вход' }).click()
    await expect(logout).toBeDisabled()
    await expect(page.locator('#logout-all')).toBeDisabled()
    await expect(page.locator('#status')).toHaveText('Отправляем приглашение…')
    connections.resolve()
    await expect(page.locator('#codex-status')).toHaveText(
      'Не удалось загрузить подключения.'
    )
    await page
      .getByRole('button', { name: 'Повторить загрузку подключений' })
      .click()
    await expect(
      page.getByRole('button', { name: /Отключить доступ/ })
    ).toBeDisabled()
    await expect(page.locator('#status')).toHaveText('Отправляем приглашение…')
  } finally {
    connections.resolve()
    invite.resolve()
  }
  await expect(logout).toBeEnabled()
  await page.route('**/api/login/logout', (route) => route.abort())
  await logout.click()
  await expect(page.locator('#status')).toContainText('Нет связи')
  await expect(logout).toBeEnabled()
  await page.route('**/api/login/session', (route) =>
    route.fulfill({ json: { authenticated: false } })
  )
  await logout.click()
  await expect(page.getByLabel('Почта', { exact: true })).toBeFocused()
})
