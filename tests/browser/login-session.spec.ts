import { expect, test } from '@playwright/test'
import { deferred } from './deferred.js'
import { origin, setSessionCookie } from './login-fixture.js'
import type {} from '../../apps/web/src/lib/fold-state.js'

test('A late response from the previous account cannot update the new session in the same tab', async ({
  page,
  context
}) => {
  await setSessionCookie(context, 'universe-browser-fixture-session')
  const oldRequest = deferred()
  const release = deferred()
  await page.route(
    '**/api/state',
    async (route) => {
      oldRequest.resolve()
      await release.promise
      await route.fulfill({ json: { 'previous-account-only': true } })
    },
    { times: 1 }
  )
  try {
    await page.goto('/')
    await oldRequest.promise
    await expect(page.locator('[data-fold="space.onboarding"]')).toBeVisible()
    await context.clearCookies()
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(page.locator('#email')).toBeFocused()
    await expect(page.locator('[data-fold="space.onboarding"]')).toHaveCount(0)
    await page.route('**/api/login/request', (route) =>
      route.fulfill({ json: { challenge: 'second' } })
    )
    await page.route('**/api/login/verify', async (route) => {
      await setSessionCookie(context, 'universe-browser-other-session')
      await route.fulfill({ json: { ok: true } })
    })
    await page.locator('#email').fill('second@example.invalid')
    await page.locator('#email').press('Enter')
    await page.locator('#code').fill('000010')
    await expect(page.locator('[data-universe-content]')).toHaveAttribute(
      'data-content-state',
      'ready'
    )
    const lateResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/state') && response.status() === 200
    )
    release.resolve()
    await lateResponse
    await expect(page.locator('.status-sync')).toHaveAttribute(
      'data-sync',
      'ok'
    )
    const folds = await page.evaluate(() => window.foldState!.get())
    expect(folds).not.toHaveProperty('previous-account-only')
    await expect(page.locator('.nav')).toBeVisible()
  } finally {
    release.resolve()
  }
})

test('Signing in in another tab opens the original link in an idle login form', async ({
  page,
  context
}) => {
  await context.route('**/api/login/request', (route) =>
    route.fulfill({ json: { challenge: 'test' } })
  )
  await context.route('**/api/login/verify', async (route) => {
    await setSessionCookie(context, 'universe-browser-second-device')
    await route.fulfill({ json: { ok: true } })
  })
  const link = '/flashcards/?origin=first-tab#review-anchor'
  const documents: string[] = []
  page.on('request', (request) => {
    if (request.isNavigationRequest()) documents.push(request.url())
  })
  await page.goto(link)
  await expect(page.locator('#email')).toBeVisible()
  const draft = await context.newPage()
  await draft.goto('/flashcards/')
  await draft.locator('#email').fill('second@example.invalid')
  const second = await context.newPage()
  await second.goto('/')
  await second.locator('#email').fill('browser@example.invalid')
  await second.locator('#email').press('Enter')
  await second.locator('#code').fill('012345')
  await expect(second.locator('[data-universe-content]')).toHaveAttribute(
    'data-content-state',
    'ready'
  )
  await expect(page.locator('[data-universe-content]')).toHaveAttribute(
    'data-content-state',
    'ready'
  )
  await expect(page).toHaveURL(origin + link)
  expect(documents).toEqual([origin + link.split('#')[0]])
  await expect(draft.locator('#email')).toHaveValue('second@example.invalid')
})
