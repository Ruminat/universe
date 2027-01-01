import { expect, test, type Page } from '@playwright/test'
import { deferred } from './deferred.js'
import { setSessionCookie } from './login-fixture.js'
import { spacePageFixture } from './space-page-fixture.js'
import type {} from '../../apps/web/src/lib/fold-state.js'

const pages = spacePageFixture()

async function openOffline(page: Page) {
  await page.route('**/api/state', (route) => route.abort('failed'))
  await page.goto('/')
  await expect(page.locator('.status-sync')).toHaveAttribute(
    'data-sync',
    'offline'
  )
}

async function openTip(page: Page) {
  await page.locator('.status-sync').click()
  await expect(page.locator('#sync-tip')).toBeVisible()
}

test.beforeEach(async ({ context }) => {
  await setSessionCookie(context, 'universe-browser-fixture-session')
})

test.afterEach(async ({ request }) => {
  await pages.cleanup(request)
})

test('Retry in the offline status tip starts sync immediately', async ({
  page
}) => {
  await openOffline(page)
  await openTip(page)
  const retry = page.getByRole('button', { name: 'Повторить' })
  await expect(retry).toBeVisible()

  const requests: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/state')
      requests.push(request.method())
  })
  await page.unroute('**/api/state')
  const first = deferred()
  await page.route('**/api/state', async (route) => {
    first.resolve()
    await route.fulfill({ json: {} })
  })
  await retry.click()
  await first.promise
  await expect(page.locator('#sync-tip')).toBeVisible()
  await expect(page.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
  await expect(retry).toBeHidden()
  expect(requests[0]).toBe('GET')
})

test('Restored network returns the indicator to ok without reload', async ({
  page
}) => {
  const documents: string[] = []
  page.on('request', (request) => {
    if (request.isNavigationRequest()) documents.push(request.url())
  })
  await openOffline(page)
  await page.unroute('**/api/state')
  await page.route('**/api/state', (route) => route.fulfill({ json: {} }))
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
  expect(documents).toHaveLength(1)
})

test('Offline tip shows the unsaved change count and updates it while open', async ({
  page
}) => {
  await pages.put(
    page.request,
    'sync-retry-count',
    'Счётчик',
    '## Карточка счётчика\n\nТекст'
  )
  await page.route('**/api/state', (route) => route.abort('failed'))
  await page.goto('/p/sync-retry-count/')
  await expect(page.locator('.status-sync')).toHaveAttribute(
    'data-sync',
    'offline'
  )
  await expect(
    page.locator('[data-fold="page:sync-retry-count:карточка-счётчика"]')
  ).toBeVisible()
  await page.evaluate(() =>
    window.foldState!.record({
      'page:sync-retry-count:карточка-счётчика': false
    })
  )
  await expect(page.locator('.status-sync')).toHaveAttribute(
    'data-sync',
    'offline'
  )
  await openTip(page)
  await expect(page.locator('.status-pending')).toHaveText(
    '1 несохранённое изменение'
  )
  await page.evaluate(() => window.foldState!.record({ 'retry.second': true }))
  await expect(page.locator('.status-pending')).toHaveText(
    '2 несохранённых изменения'
  )
})

test('Retry sends changes left by another closed tab', async ({
  context,
  page
}) => {
  await pages.put(
    page.request,
    'sync-retry-tabs',
    'Вкладки',
    '## Карточка вкладок\n\nТекст'
  )
  const fold = 'page:sync-retry-tabs:карточка-вкладок'
  const first = await context.newPage()
  await first.route('**/api/state', (route) => route.abort('failed'))
  await first.goto('/p/sync-retry-tabs/')
  await expect(first.locator(`[data-fold="${fold}"]`)).toBeVisible()
  await first.evaluate((id) => window.foldState!.record({ [id]: false }), fold)
  await expect(first.locator('.status-sync')).toHaveAttribute(
    'data-sync',
    'offline'
  )
  await first.close()

  await page.route('**/api/state', (route) => route.abort('failed'))
  await page.goto('/p/sync-retry-tabs/')
  await expect(page.locator('.status-sync')).toHaveAttribute(
    'data-sync',
    'offline'
  )
  await page.locator('.status-sync').click()
  await expect(page.locator('.status-pending')).toHaveText(
    '1 несохранённое изменение'
  )
  const methods: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/state')
      methods.push(request.method())
  })
  await page.unroute('**/api/state')
  await page.route('**/api/state', (route) =>
    route.fulfill({
      json:
        route.request().method() === 'PATCH'
          ? route.request().postDataJSON()
          : {}
    })
  )
  await page.getByRole('button', { name: 'Повторить' }).click()
  await expect(page.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
  await expect(page.locator('.status-pending')).toBeHidden()
  expect(methods).toContain('PATCH')
})

test('Online during a held retry does not start a second sync', async ({
  page
}) => {
  await openOffline(page)
  await openTip(page)
  await page.unroute('**/api/state')
  const hold = deferred()
  let gets = 0
  await page.route('**/api/state', async (route) => {
    if (route.request().method() === 'GET') gets++
    await hold.promise
    await route.abort('failed')
  })
  await page.getByRole('button', { name: 'Повторить' }).click()
  await expect.poll(() => gets).toBe(1)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(() => gets).toBe(1)
  hold.resolve()
  await expect(page.locator('.status-sync')).toHaveAttribute(
    'data-sync',
    'offline'
  )
  await expect(page.getByRole('button', { name: 'Повторить' })).toBeVisible()
})

test('A second retry click does not start a parallel sync', async ({
  page
}) => {
  await openOffline(page)
  await openTip(page)
  await page.unroute('**/api/state')
  const hold = deferred()
  let gets = 0
  await page.route('**/api/state', async (route) => {
    if (route.request().method() === 'GET') gets++
    await hold.promise
    await route.fulfill({ json: {} })
  })
  const retry = page.getByRole('button', { name: 'Повторить' })
  await retry.click()
  await expect.poll(() => gets).toBe(1)
  await page.evaluate(() =>
    document.querySelector<HTMLButtonElement>('.status-retry')!.click()
  )
  expect(gets).toBe(1)
  hold.resolve()
  await expect(page.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
})

test('Keyboard can reach retry and focus returns after the button disappears', async ({
  page
}) => {
  await openOffline(page)
  await page.locator('.status-sync').focus()
  await expect(page.locator('#sync-tip')).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Повторить' })).toBeFocused()
  await page.unroute('**/api/state')
  await page.route('**/api/state', (route) => route.fulfill({ json: {} }))
  await page.keyboard.press('Enter')
  await expect(page.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
  await expect(page.locator('.status-sync')).toBeFocused()
  await expect(page.getByRole('button', { name: 'Повторить' })).toBeHidden()
})

test.describe('Retry layout on a wide screen', () => {
  test.use({
    viewport: { width: 1280, height: 800 },
    isMobile: false,
    hasTouch: false,
    deviceScaleFactor: 1
  })

  test('Retry stays inside the header tip on desktop', async ({ page }) => {
    await openOffline(page)
    const nav = page.locator('.nav')
    const before = await nav.boundingBox()
    await page.locator('.status-sync').hover()
    const retry = page.getByRole('button', { name: 'Повторить' })
    await expect(retry).toBeVisible()
    const target = (await retry.boundingBox())!
    await page.mouse.move(target.x + 8, target.y + target.height / 2, {
      steps: 30
    })
    await expect(retry).toBeVisible()
    const tip = await page.locator('#sync-tip').boundingBox()
    const button = await retry.boundingBox()
    expect(tip!.x).toBeGreaterThanOrEqual(0)
    expect(tip!.x + tip!.width).toBeLessThanOrEqual(1280)
    expect(button!.height).toBeGreaterThanOrEqual(32)
    const after = await nav.boundingBox()
    expect(after!.height).toBe(before!.height)
  })
})

test('A queue larger than one batch keeps sending until it is empty', async ({
  page
}) => {
  const patches: Record<string, boolean>[] = []
  await page.route('**/api/state', async (route) => {
    if (route.request().method() === 'PATCH') {
      patches.push(route.request().postDataJSON() as Record<string, boolean>)
      await route.fulfill({ json: route.request().postDataJSON() })
      return
    }
    await route.fulfill({ json: {} })
  })
  await page.goto('/')
  await expect(page.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
  await page.evaluate(() => {
    const changes: Record<string, boolean> = {}
    for (let i = 0; i < 201; i++) changes[`batch.${i}`] = true
    window.foldState!.record(changes)
  })
  await expect.poll(() => patches.length).toBe(2)
  expect(Object.keys(patches[0] ?? {})).toHaveLength(200)
  expect(Object.keys(patches[1] ?? {})).toHaveLength(1)
  await expect(page.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
  await expect(page.locator('.status-pending')).toBeHidden()
})

test('A change during an in-flight save is sent in the next patch', async ({
  page
}) => {
  const patches: Record<string, boolean>[] = []
  const first = deferred()
  await page.route('**/api/state', async (route) => {
    if (route.request().method() === 'PATCH') {
      patches.push(route.request().postDataJSON() as Record<string, boolean>)
      if (patches.length === 1) await first.promise
      await route.fulfill({ json: route.request().postDataJSON() })
      return
    }
    await route.fulfill({ json: {} })
  })
  await page.goto('/')
  await expect(page.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
  await page.evaluate(() => window.foldState!.record({ 'hold.first': true }))
  await expect.poll(() => patches.length).toBe(1)
  await page.evaluate(() => window.foldState!.record({ 'hold.second': false }))
  first.resolve()
  await expect.poll(() => patches.length).toBe(2)
  expect(patches[1]).toEqual({ 'hold.second': false })
  await expect(page.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
})

test('Two tabs keep different pending fold changes', async ({
  context,
  page
}) => {
  const patches: Record<string, boolean>[] = []
  const hold = deferred()
  await context.route('**/api/state', async (route) => {
    if (route.request().method() === 'PATCH') {
      patches.push(route.request().postDataJSON() as Record<string, boolean>)
      if (patches.length === 1) await hold.promise
      await route.fulfill({ json: route.request().postDataJSON() })
      return
    }
    await route.fulfill({ json: {} })
  })
  await page.goto('/')
  const other = await context.newPage()
  await other.goto('/')
  await expect(page.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
  await expect(other.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
  await page.evaluate(() => window.foldState!.record({ 'tab.one': true }))
  await expect.poll(() => patches.length).toBe(1)
  await other.evaluate(() => window.foldState!.record({ 'tab.two': false }))
  hold.resolve()
  await expect
    .poll(() => patches.some((patch) => patch['tab.two'] === false))
    .toBe(true)
  await expect(page.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
  await expect(other.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
  await other.close()
})

test('Legacy trip fold keys are migrated before sync', async ({ page }) => {
  const patches: Record<string, boolean>[] = []
  await page.route('**/api/state', async (route) => {
    if (route.request().method() === 'PATCH') {
      patches.push(route.request().postDataJSON() as Record<string, boolean>)
      await route.fulfill({ json: route.request().postDataJSON() })
      return
    }
    await route.fulfill({ json: {} })
  })
  await page.goto('/')
  await expect(page.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
  const pendingKey = await page.evaluate(() => {
    const key =
      Object.keys(localStorage).find((name) =>
        name.startsWith('folds-pending')
      ) ?? 'folds-pending'
    localStorage.setItem(
      key,
      JSON.stringify({ card: false, 'travel.trip/old': true })
    )
    return key
  })
  expect(pendingKey.startsWith('folds-pending')).toBe(true)
  await page.reload()
  await expect.poll(() => patches.length).toBeGreaterThan(0)
  const sent = Object.assign({}, ...patches)
  expect(sent.card).toBe(false)
  expect(sent['travel.trip/old']).toBeUndefined()
  expect(
    Object.keys(sent).some((key) => key.startsWith('travel:') && sent[key])
  ).toBe(true)
})

test('Retry button is large enough to tap at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openOffline(page)
  const nav = page.locator('.nav')
  const before = await nav.boundingBox()
  await openTip(page)
  const retry = page.getByRole('button', { name: 'Повторить' })
  const tip = await page.locator('#sync-tip').boundingBox()
  const button = await retry.boundingBox()
  expect(tip!.x).toBeGreaterThanOrEqual(0)
  expect(tip!.x + tip!.width).toBeLessThanOrEqual(390)
  expect(button!.height).toBeGreaterThanOrEqual(32)
  const after = await nav.boundingBox()
  expect(after!.height).toBe(before!.height)
})
