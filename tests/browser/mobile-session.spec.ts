import { deferred } from './deferred.js'
import {
  fixtureSession,
  origin,
  otherSession,
  setSessionCookie,
  useFixtureSession
} from './mobile-fixture.js'
import { expect, test } from '@playwright/test'

useFixtureSession()

test('Вход возвращает к deep link, выход очищает кэш открытых вкладок', async ({
  context,
  page
}) => {
  async function holdCacheLock() {
    const holder = await context.newPage()
    await holder.goto('/login')
    await holder.evaluate(
      () =>
        new Promise<void>((resolve) => {
          void navigator.locks.request('universe-content-v1', () => {
            resolve()
            return new Promise<void>(() => {})
          })
        })
    )
    return holder
  }
  const seeded = await page.request.get('/api/login/session', {
    headers: { Cookie: `__Host-universe=${fixtureSession}` }
  })
  const { context: seededCtx } = (await seeded.json()) as { context: string }
  await page.request.post('/api/v1/flashcards/page', {
    headers: {
      Cookie: `__Host-universe=${fixtureSession}`,
      Origin: origin,
      'X-Universe-Session': seededCtx
    }
  })
  await context.clearCookies()
  const documents: string[] = []
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame())
      documents.push(request.url())
  })
  const path = '/?from=email#find=space.onboarding'
  const response = await page.goto(path)
  expect(await response?.text()).not.toContain('Кленогорск')
  const email = page.getByRole('textbox', { name: 'Почта', exact: true })
  await expect(email).toBeFocused()
  await expect(page.locator('.nav')).toBeHidden()
  await expect(page.locator('[data-content-view] [data-fold]')).toHaveCount(0)
  // Only delivery is simulated. Go and SQLite verify the challenge and issue the session cookie.
  await page.route('**/api/login/request', (route) =>
    route.fulfill({ json: { challenge: 'browser-test-challenge' } })
  )
  await email.fill('browser@example.invalid')
  await email.press('Enter')
  const code = page.getByLabel('Код из письма', { exact: true })
  await expect(code).toBeFocused()
  await expect(
    page.getByText('Введите 6 цифр из письма для browser@example.invalid')
  ).toBeVisible()
  const loginLock = await holdCacheLock()
  await code.focus()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() => navigator.clipboard.writeText('046810'))
  await code.press('ControlOrMeta+v')
  const onboarding = page.locator('[data-fold="space.onboarding"]')
  await expect(onboarding).toBeVisible()
  await expect(onboarding).toHaveAttribute('data-open', 'true')
  await expect(page).toHaveURL(new URL(path, origin).href)
  await loginLock.close()
  const direct = await context.newPage()
  await direct.goto(path)
  await expect(direct.locator('[data-fold="space.onboarding"]')).toBeVisible()
  await expect(direct.locator('#email')).toHaveCount(0)
  await direct.close()

  const other = await context.newPage()
  await other.goto('/')
  await expect(other.locator('[data-private-vault]')).toBeVisible()
  await other.evaluate(() => {
    localStorage.setItem('universe:vault-folded', '["fixture"]')
  })
  // Back during logout returns to a real section entry. The settings panel adds none.
  await page.getByRole('button', { name: 'Открыть навигацию' }).click()
  await page
    .getByRole('dialog', { name: 'Навигация' })
    .getByRole('link', { name: /Flashcards/ })
    .click()
  await expect(page).toHaveTitle('Flashcards')
  await page.getByRole('button', { name: 'Настройки', exact: true }).click()
  const logoutLock = await holdCacheLock()
  const revoked = deferred()
  const deliver = deferred()
  await page.route('**/api/login/logout', async (route) => {
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    revoked.resolve()
    await deliver.promise
    await route.fulfill({ response })
  })
  try {
    await page.getByRole('button', { name: 'Выйти на этом устройстве' }).click()
    await revoked.promise
    expect(
      await (await page.request.get('/api/login/session')).json()
    ).toMatchObject({ authenticated: false })
    await page.goBack()
    await expect(page).toHaveURL(new URL(path, origin).href)
    await expect(page.locator('.nav')).toBeHidden()
    await expect(onboarding).toHaveCount(0)
  } finally {
    deliver.resolve()
  }
  await expect(page.locator('#email')).toBeVisible()
  expect(documents).toEqual([new URL(path.split('#')[0]!, origin).href])
  await logoutLock.close()
  await expect(
    other.getByRole('heading', { name: 'Войдите в Universe' })
  ).toBeVisible()
  await expect(other.locator('[data-content-view] [data-fold]')).toHaveCount(0)
  await expect(other.locator('[data-private-vault]')).toBeHidden()
  expect(
    await other.evaluate(() =>
      ['folds', 'folds-pending', 'universe:vault-folded'].map((key) =>
        localStorage.getItem(key)
      )
    )
  ).toEqual([null, null, null])
  await expect
    .poll(() =>
      other.evaluate(async () =>
        (await caches.keys()).some((name) =>
          name.startsWith('universe-content-v1')
        )
      )
    )
    .toBe(false)
  await expect
    .poll(() =>
      other.evaluate(async () =>
        (await indexedDB.databases()).some(({ name }) =>
          name?.startsWith('universe-cards.')
        )
      )
    )
    .toBe(false)
})

test('Администратор разрешает вход по email из настроек', async ({
  context,
  page
}) => {
  await page.goto('/login')
  const invite = page.getByRole('region', { name: 'Администрирование' })
  await expect(invite).toBeVisible()
  await invite
    .getByLabel('Почта нового пользователя')
    .fill('invited@example.invalid')
  await invite.getByRole('button', { name: 'Разрешить вход' }).click()
  await expect(page.locator('#status')).toContainText('Вход разрешён')
  const row = invite.getByRole('listitem').filter({
    hasText: 'invited@example.invalid'
  })
  await expect(row).toContainText('Приглашение до')

  await setSessionCookie(context, otherSession)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Настройки' })).toBeVisible()
  await expect(invite).toBeHidden()
  await expect(
    page.getByRole('link', { name: 'Скачать Android APK' })
  ).toBeHidden()
})
