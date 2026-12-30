import { expect, test } from '@playwright/test'
import { deferred } from './deferred.js'
import { setSessionCookie } from './login-fixture.js'

test('Settings load administration only for admins and manage pending invites', async ({
  page,
  context
}, testInfo) => {
  const adminModules: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (
      path.endsWith('/login/admin.js') ||
      /^\/_astro\/admin\.[\w-]+\.js$/.test(path)
    )
      adminModules.push(path)
  })
  await setSessionCookie(context, 'universe-browser-other-session')
  await page.goto('/login')
  const admin = page.getByRole('region', { name: 'Администрирование' })
  await expect(page.getByRole('heading', { name: 'Настройки' })).toBeVisible()
  await expect(admin).toBeHidden()
  expect(adminModules).toEqual([])

  await setSessionCookie(context, 'universe-browser-fixture-session')
  await page.reload()
  await expect(admin).toBeVisible()
  const allowlist = '**/api/v1/admin/allowlist'
  const second = admin.getByRole('button', {
    name: 'Удалить из белого списка second@example.invalid'
  })
  await expect(second).toBeVisible()
  await page.route(allowlist, (route) => route.abort(), { times: 1 })
  const address = 'admin-invite-browser@example.invalid'
  await admin.getByLabel('Почта нового пользователя').fill(address)
  await admin.getByRole('button', { name: 'Разрешить вход' }).click()
  const revoke = admin.getByRole('button', {
    name: 'Удалить из белого списка ' + address
  })
  await expect(admin.getByText(/Вход разрешён до/)).toBeVisible()
  await expect(second).toBeVisible()
  await admin.getByRole('button', { name: 'Повторить загрузку списка' }).click()
  await expect(revoke).toBeVisible()
  expect(adminModules).toHaveLength(1)
  expect(
    await revoke.evaluate((button) => button.scrollWidth <= button.clientWidth)
  ).toBe(true)
  await admin.screenshot({
    path: testInfo.outputPath('admin-allowlist-mobile.png')
  })
  await page.route(allowlist, (route) =>
    route.request().method() === 'GET' ? route.abort() : route.continue()
  )
  await revoke.click()
  await expect(admin.getByText('Адрес удалён из белого списка.')).toBeVisible()
  await expect(
    admin.getByText('Не удалось загрузить белый список.')
  ).toBeVisible()
  await expect(revoke).toHaveCount(0)
  await expect(second).toBeVisible()
  await page.unroute(allowlist)
  await admin.getByRole('button', { name: 'Повторить загрузку списка' }).click()
  await expect(
    admin.getByText('Не удалось загрузить белый список.')
  ).toBeHidden()
  await expect(second).toBeVisible()
  await expect(revoke).toHaveCount(0)
})

test('Settings offer an Android download only when the APK is available', async ({
  context,
  page
}) => {
  await setSessionCookie(context, 'universe-browser-fixture-session')
  await page.route('**/download/android.apk', (route) =>
    route.fulfill({ status: 404 })
  )
  const missing = page.waitForResponse('**/download/android.apk')
  await page.goto('/login')
  expect((await missing).request().method()).toBe('HEAD')
  const link = page.getByRole('link', { name: 'Скачать Android APK' })
  await expect(link).toBeHidden()
  const apk = deferred()
  const connections = deferred()
  await page.route('**/download/android.apk', async (route) => {
    await apk.promise
    await route.fulfill({
      status: 200,
      contentType: 'application/vnd.android.package-archive'
    })
  })
  await page.route('**/api/v1/oauth/connections', async (route) => {
    await connections.promise
    await route.fulfill({
      json: [{ id: 'synthetic', scope: 'manage:universe' }]
    })
  })
  try {
    await page.reload()
    await page.evaluate(() => document.fonts.ready)
    const invite = page.locator('#invite-email')
    const logout = page.locator('#logout')
    await invite.focus()
    const before = await Promise.all([
      invite.boundingBox(),
      logout.boundingBox()
    ])
    apk.resolve()
    connections.resolve()
    await expect(link).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Отключить доступ ко всем разделам' })
    ).toBeVisible()
    await expect(invite).toBeFocused()
    expect(
      await Promise.all([invite.boundingBox(), logout.boundingBox()])
    ).toEqual(before)
  } finally {
    apk.resolve()
    connections.resolve()
  }
})

test('Settings revoke ChatGPT and Codex independently', async ({
  page,
  context
}, testInfo) => {
  await setSessionCookie(context, 'universe-browser-fixture-session')
  const expiresAt = 2_500_000_000
  let grants = [
    { id: 'full', scope: 'manage:universe', expiresAt },
    { id: 'short', scope: 'sort:documents', expiresAt },
    { id: 'long', scope: 'sort:documents', expiresAt: expiresAt + 86_400 },
    { id: 'chatgpt', scope: 'read:travel', expiresAt },
    { id: 'chatgpt-reader', scope: 'read:universe', expiresAt }
  ]
  await page.route('**/api/v1/oauth/connections', (route) => {
    if (route.request().method() === 'DELETE') {
      grants = []
      return route.fulfill({ status: 204 })
    }
    return route.fulfill({ json: grants })
  })
  await page.route('**/api/v1/agents/short', (route) => {
    expect(route.request().method()).toBe('DELETE')
    grants = grants.filter((grant) => grant.id !== 'short')
    return route.fulfill({ status: 204 })
  })
  await page.route('**/api/v1/agents/chatgpt', (route) => {
    expect(route.request().method()).toBe('DELETE')
    grants = grants.filter((grant) => grant.id !== 'chatgpt')
    return route.fulfill({ status: 204 })
  })
  await page.route('**/api/v1/agents/chatgpt-reader', (route) => {
    expect(route.request().method()).toBe('DELETE')
    grants = grants.filter((grant) => grant.id !== 'chatgpt-reader')
    return route.fulfill({ status: 204 })
  })
  await page.route('**/download/android.apk', (route) =>
    route.fulfill({ contentType: 'application/vnd.android.package-archive' })
  )
  await page.goto('/login')
  const rows = page
    .getByRole('region', { name: 'Доступ MCP-клиентов' })
    .getByRole('listitem')
  await expect(rows).toHaveCount(5)
  await expect(rows.first()).toContainText('До отключения')
  const limited = rows.nth(1)
  await expect(limited).toContainText('Разбор документов')
  await expect(limited).toContainText('2049')
  const all = page.getByRole('button', {
    name: 'Отключить все подключения MCP'
  })
  await expect(all).toBeVisible()
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBe(width)
    const details = await limited.locator('.grant-details').boundingBox()
    const action = await limited.getByRole('button').boundingBox()
    expect(
      details &&
        action &&
        (details.x + details.width <= action.x ||
          details.y + details.height <= action.y)
    ).toBeTruthy()
    await page.screenshot({
      path: testInfo.outputPath('settings-' + width + '.png'),
      fullPage: true,
      scale: 'css'
    })
  }
  await limited.getByRole('button').click()
  await expect(rows).toHaveCount(4)
  await expect(all).toBeVisible()
  await rows
    .getByRole('button', { name: 'Отключить ChatGPT от поездок' })
    .click()
  await expect(rows).toHaveCount(3)
  await rows
    .getByRole('button', { name: 'Отключить ChatGPT от всех разделов' })
    .click()
  await expect(rows).toHaveCount(2)
  await expect(all).toBeVisible()
  await all.click()
  await expect(page.getByText('Нет активных подключений.')).toBeVisible()
  await expect(all).toBeHidden()
  await expect(rows).toHaveCount(0)
})
