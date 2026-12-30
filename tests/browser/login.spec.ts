import { expect, test } from '@playwright/test'
import { deferred } from './deferred.js'
import { origin, setSessionCookie } from './login-fixture.js'

test('Guests see only email, then a focused numeric field. Verification and resend are single flight', async ({
  page
}, testInfo) => {
  const initial = deferred()
  await page.route('**/api/login/session', async (route) => {
    await initial.promise
    await route.fulfill({ json: { authenticated: false } })
  })
  try {
    await page.goto('/flashcards/?ref=mail#review')
    await expect(page.locator('.nav')).toBeHidden()
    await expect(page.locator('header.top')).toBeHidden()
    await expect(page.locator('.content-bootstrap')).toBeHidden()
    await expect(page.locator('[data-content-feedback]')).toBeHidden()
    const loader = page.locator('[data-session-pending] .session-loader')
    await expect(loader).toHaveCSS('opacity', '1')
    expect(
      await loader.evaluate(
        (node) => getComputedStyle(node, '::before').animationName
      )
    ).toBe('none')
    await page.screenshot({ path: testInfo.outputPath('session-loader.png') })
    await page.keyboard.press('Control+k')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  } finally {
    initial.resolve()
  }

  let sends = 0
  const sending = deferred()
  await page.route('**/api/login/request', async (route) => {
    sends++
    if (sends === 1) return route.abort()
    if (sends === 3)
      return route.fulfill({
        status: 429,
        headers: { 'Retry-After': '3' },
        body: 'Попробуйте позже'
      })
    if (sends === 2) await sending.promise
    return route.fulfill({
      json: {
        challenge: 'challenge-' + sends,
        resendAfterSeconds: 60,
        expiresInSeconds: 600
      }
    })
  })
  const attempts: { code: string; challenge: string }[] = []
  const first = deferred()
  await page.route('**/api/login/verify', async (route) => {
    attempts.push(route.request().postDataJSON())
    if (attempts.length === 1) await first.promise
    await route.fulfill({
      status: 401,
      body: 'Код недействителен. Проверь его или запроси новый.'
    })
  })
  const email = page.getByLabel('Почта', { exact: true })
  await expect(email).toBeFocused()
  await expect(email).toHaveAttribute('placeholder', 'name@example.com')
  await page.screenshot({ path: testInfo.outputPath('email.png') })
  await email.fill('reader@example.invalid')
  await email.press('Enter')
  await expect(page.locator('#status')).toContainText('Нет связи')
  await expect(email).toHaveValue('reader@example.invalid')
  await page.clock.install()
  try {
    await page.getByRole('button', { name: 'Получить код' }).click()
    await expect(
      page.getByRole('button', { name: 'Отправляем код…' })
    ).toBeDisabled()
    await expect(page.locator('#status')).toHaveText('Отправляем код…')
  } finally {
    sending.resolve()
  }
  const code = page.getByLabel('Код из письма')
  await expect(code).toBeFocused()
  await expect(code).toHaveAttribute('placeholder', '••••••')
  await expect(page.locator('#code-help')).toHaveCSS(
    'color',
    'rgb(163, 157, 149)'
  )
  await expect(page.locator('#code-help')).toHaveCSS('font-size', '14px')
  await expect(page.locator('[data-session-pending]')).toBeHidden()
  await expect(
    page.getByRole('heading', { name: 'Код из письма' })
  ).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('code.png') })
  await expect(code).toHaveAttribute('inputmode', 'numeric')
  await expect(code).toHaveAttribute('autocomplete', 'one-time-code')
  expect((await code.boundingBox())!.height).toBeGreaterThanOrEqual(56)
  expect(await page.locator('#code-form button[type=submit]').count()).toBe(0)
  await expect(page.locator('#again')).toBeDisabled()
  await page.getByRole('button', { name: 'Изменить почту' }).click()
  await expect(email).toHaveValue('reader@example.invalid')
  await page.getByRole('button', { name: 'Ввести код из письма' }).click()
  await expect(code).toBeFocused()
  expect(sends).toBe(2)
  await code.pressSequentially('01234')
  expect(attempts).toEqual([])
  try {
    await code.press('5')
    await expect.poll(() => attempts.length).toBe(1)
    await code.dispatchEvent('input')
    await code.press('Enter')
    expect(attempts).toEqual([{ challenge: 'challenge-2', code: '012345' }])
    await page.setViewportSize({ width: 390, height: 340 })
  } finally {
    first.resolve()
  }
  await expect(code).toBeFocused()
  await expect(code).toHaveValue('')
  await expect(page.locator('#status')).toContainText('Код недействителен')
  await expect(page.locator('#status')).toBeInViewport()
  await expect(code).toBeInViewport()
  await page.setViewportSize({ width: 390, height: 844 })
  await code.fill('654321')
  await expect.poll(() => attempts.length).toBe(2)
  await expect(code).toHaveValue('')
  await page.clock.fastForward(60_001)
  await page.locator('#again').click()
  await expect(page.locator('#status')).toHaveText(
    'Подождите перед повторной отправкой.'
  )
  await expect(page.locator('#again')).toBeDisabled()
  await page.clock.fastForward(3100)
  await page.locator('#again').click()
  await expect(code).toBeFocused()
  await expect(page.locator('#status')).toBeEmpty()
  expect(attempts).toHaveLength(2)
  // A system OTP suggestion sets the whole value and emits one input event.
  await code.evaluate((input: HTMLInputElement) => {
    input.value = '000012'
    input.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        inputType: 'insertReplacementText'
      })
    )
  })
  await expect
    .poll(() => attempts.at(-1))
    .toEqual({ challenge: 'challenge-4', code: '000012' })
})

test('Reload restores the email challenge and pasted separators preserve all six digits', async ({
  page,
  context
}) => {
  let sends = 0
  await page.route('**/api/login/request', (route) => {
    sends++
    return route.fulfill({
      json: {
        challenge: 'first-delivery',
        resendAfterSeconds: 60,
        expiresInSeconds: 600
      }
    })
  })
  await page.goto('/flashcards/?from=mail#review')
  await page.getByLabel('Почта', { exact: true }).fill('second@example.invalid')
  await page.getByRole('button', { name: 'Получить код' }).click()
  const code = page.getByLabel('Код из письма')
  await expect(code).toBeFocused()
  await code.pressSequentially('01')
  await page.reload()
  await expect(code).toBeFocused()
  await expect(code).toHaveValue('')
  await expect(page.locator('#recipient')).toContainText(
    'second@example.invalid'
  )
  await expect(page.locator('#again')).toBeDisabled()
  expect(sends).toBe(1)
  const attempts: unknown[] = []
  await page.route('**/api/login/verify', async (route) => {
    attempts.push(route.request().postDataJSON())
    await setSessionCookie(context, 'universe-browser-other-session')
    await route.fulfill({ json: { ok: true } })
  })
  await code.fill('012 3456')
  await expect(page.locator('#status')).toHaveText(
    'Введите только 6 цифр кода.'
  )
  expect(attempts).toEqual([])
  await code.selectText()
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(async () => {
    await navigator.clipboard.writeText('012 345')
  })
  await code.press(process.platform === 'darwin' ? 'Meta+v' : 'Control+v')
  await expect(page.locator('[data-universe-content]')).toHaveAttribute(
    'data-content-state',
    'ready'
  )
  expect(attempts).toEqual([{ challenge: 'first-delivery', code: '012345' }])
  await expect(page).toHaveURL(origin + '/flashcards/?from=mail#review')
  expect(
    await page.evaluate(() => sessionStorage.getItem('universe:email-delivery'))
  ).toBeNull()
})

for (const [next, expected] of [
  ['/flashcards/?via=old#review', '/flashcards/?via=old#review']
] as const) {
  test(
    'Web login opens the allowed destination in the same document ' +
      (next || '(default)'),
    async ({ page, context }) => {
      const documents: string[] = []
      page.on('request', (request) => {
        if (request.isNavigationRequest()) documents.push(request.url())
      })
      await page.route('**/api/login/request', (route) =>
        route.fulfill({ json: { challenge: 'test' } })
      )
      await page.route('**/api/login/verify', async (route) => {
        await setSessionCookie(context, 'universe-browser-other-session')
        await route.fulfill({ json: { ok: true } })
      })
      await page.goto(
        '/login' + (next ? '#' + new URLSearchParams({ next }) : '')
      )
      await page
        .getByLabel('Почта', { exact: true })
        .fill('second@example.invalid')
      await page.getByRole('button', { name: 'Получить код' }).click()
      const code = page.getByLabel('Код из письма')
      await expect(code).toBeFocused()
      await code.pressSequentially('000123')
      await expect(page).toHaveURL(origin + expected)
      await expect(page.locator('[data-universe-content]')).toHaveAttribute(
        'data-content-state',
        'ready'
      )
      await expect(page.locator('.nav')).toBeVisible()
      await expect(page.locator('h1.brand')).toBeFocused()
      await expect(page.locator('h1.brand')).toHaveCSS('outline-style', 'none')
      expect(documents).toEqual([origin + '/login'])
    }
  )
}
