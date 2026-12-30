import { fixturePinId, fixturePinPath } from './card-fixture.js'
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  deviceSession,
  newDeviceKey,
  newSession,
  seal
} from '../../apps/web/src/lib/vault.js'
import { deferred } from './deferred.js'
import { cachedVaults, cookie } from './private-cards-fixture.js'
import { summaryEndpoint } from './summary-fixture.js'

async function checkMobileHeader(page: Page, card: Locator) {
  const viewport = page.viewportSize()!
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ ...viewport, width })
    const fits = await card.evaluate((el) => {
      const actions = el.querySelector<HTMLElement>('.vc-actions')!
      const controls = actions.getBoundingClientRect()
      const bounds = el.getBoundingClientRect()
      const readable = ['.vc-icon', '.vc-title', '.vc-badge'].every(
        (selector) => {
          const part = el.querySelector<HTMLElement>(selector)!
          const box = part.getBoundingClientRect()
          return (
            box.width > 0 &&
            part.clientWidth >= part.scrollWidth &&
            box.bottom <= controls.top
          )
        }
      )
      return (
        readable &&
        controls.left >= bounds.left &&
        controls.right <= bounds.right &&
        actions.scrollWidth <= actions.clientWidth &&
        bounds.right <= window.innerWidth
      )
    })
    expect(fits, `Заголовок и действия помещаются при ширине ${width} px`).toBe(
      true
    )
  }
  await page.setViewportSize(viewport)
}

test('Сейфы читаются по востребованию и получают свежую ревизию при открытии', async ({
  page,
  context
}) => {
  await context.addCookies([
    { ...cookie, value: 'universe-browser-fixture-session' }
  ])
  const key = newDeviceKey()
  const pin = '3579'
  const legacySession = await newSession(pin, key)
  const legacy = JSON.parse(
    await seal(legacySession, {
      items: [{ id: 'first', name: 'Старый сейф', value: 'fixture' }]
    })
  )
  delete legacy.pl
  let legacyEnvelope = { rev: 1, blob: JSON.stringify(legacy) }
  const delayedPin = deferred()
  let holdPinRead = false
  const device = await deviceSession(key)
  const deviceId = '00112233445566778899aabbccddeeff'
  const noteId = '112233445566778899aabbccddeeff00'
  const pinId = '2233445566778899aabbccddeeff0011'
  const devicePath = '/api/v1/cards/device/' + deviceId
  const notePath = '/api/v1/cards/markdown/' + noteId
  const pinPath = '/api/v1/cards/pin/' + pinId
  const deviceRead = deferred()
  let pinEnvelope = {
    rev: 1,
    blob: await seal(await newSession('357924681357', key), { items: [] })
  }
  let deviceEnvelope = {
    rev: 1,
    blob: await seal(device, {
      items: [{ id: 'first', name: 'Первый снимок', value: 'fixture' }]
    })
  }
  const { userId } = await (await page.request.get('/api/login/session')).json()
  await page.addInitScript(
    ({ storageKey, key }) => localStorage.setItem(storageKey, key),
    { storageKey: 'universe:vault-device.' + userId, key }
  )
  let folds = { [fixturePinId]: false, [deviceId]: false, [pinId]: true }
  await page.route('**/api/state', (route) => {
    if (route.request().method() === 'PATCH')
      folds = { ...folds, ...route.request().postDataJSON() }
    return route.fulfill({ json: folds })
  })
  await page.route(summaryEndpoint, (route) =>
    route.fulfill({
      json: {
        version: 'private-cards-v1',
        kinds: {},
        capabilities: { phrasebook: false },
        navigation: { sections: [], pages: [] },
        hasFlashcards: false,
        hasPrivateCards: true
      }
    })
  )
  await page.route('**/api/v1/cards', (route) =>
    route.fulfill({
      json: [
        { id: fixturePinId, kind: 'pin', dk: legacySession.dk },
        { id: deviceId, kind: 'device', dk: device.dk, rev: 1 },
        { id: noteId, kind: 'markdown' },
        {
          id: pinId,
          kind: 'pin',
          dk: legacySession.dk,
          name: 'Семейные карты',
          icon: 'card'
        }
      ]
    })
  )
  await page.route('**' + notePath, (route) =>
    route.fulfill({ json: { rev: 1, blob: '**Заметка**' } })
  )
  const conditional = (url: string, doc: { rev: number; blob: string }) =>
    new URL(url).searchParams.get('since') === String(doc.rev)
      ? { rev: doc.rev, unchanged: true }
      : doc
  await page.route(
    (url) => url.pathname === pinPath,
    (route) =>
      route.fulfill({ json: conditional(route.request().url(), pinEnvelope) })
  )
  await page.route(
    (url) => url.pathname === devicePath,
    async (route) => {
      await deviceRead.promise
      await route.fulfill({
        json: conditional(route.request().url(), deviceEnvelope)
      })
    }
  )
  await page.route(
    (url) => url.pathname === fixturePinPath,
    async (route) => {
      if (holdPinRead) await delayedPin.promise
      await route.fulfill({
        json: conditional(route.request().url(), legacyEnvelope)
      })
    }
  )
  const requests: string[] = []
  page.on('request', (request) => {
    const { pathname, search } = new URL(request.url())
    if (pathname.startsWith('/api/v1/cards'))
      requests.push(`${request.method()} ${pathname}${search}`)
  })
  const cards = page.locator('[data-private-vault]')
  const pinCard = cards.locator(`[data-fold="${fixturePinId}"]`)
  const deviceCard = cards.locator('[data-kind="device"]')
  const customPinCard = cards.locator(`[data-fold="${pinId}"]`)
  const deviceHead = deviceCard.locator('.fold-head')
  const pinField = pinCard.getByLabel('Пин', { exact: true })
  try {
    await page.goto('/')
    await expect(cards.locator('strong', { hasText: 'Заметка' })).toBeVisible()
    await expect(deviceCard.locator('.vault-placeholder')).toBeHidden()
    const customPinHead = customPinCard.locator('.fold-head')
    await expect(customPinHead).toHaveAttribute('aria-expanded', 'true')
    await expect(customPinCard.locator('.dots i')).toHaveCount(12)
    await checkMobileHeader(page, customPinCard)
    expect(requests.shift()).toBe('GET /api/v1/cards')
    expect(requests.splice(0).sort()).toEqual([
      'GET ' + notePath,
      'GET ' + pinPath
    ])

    await deviceHead.click()
    await expect(deviceCard.locator('.vault-placeholder')).toBeVisible()
    deviceRead.resolve()
    await expect(deviceCard.getByText('Первый снимок')).toBeVisible()
    expect(requests.splice(0)).toEqual(['GET ' + devicePath])
    await expect(
      deviceCard.getByRole('button', { name: 'Скрыть секреты' })
    ).toHaveCount(0)
    await expect(
      deviceCard.getByRole('button', { name: 'Открыть' })
    ).toHaveCount(0)
    await deviceHead.click()
    await expect(deviceCard.getByText('Первый снимок')).toHaveCount(0)
    await deviceHead.click()
    await expect(deviceCard.getByText('Первый снимок')).toBeVisible()
    expect(requests.splice(0)).toEqual(['GET ' + devicePath + '?since=1'])
    await deviceHead.click()
    deviceEnvelope = {
      rev: 2,
      blob: await seal(device, {
        items: [{ id: 'fresh', name: 'Свежий снимок', value: 'fixture' }]
      })
    }
    await deviceHead.click()
    await expect(deviceCard.getByText('Свежий снимок')).toBeVisible()
    expect(requests.splice(0)).toEqual(['GET ' + devicePath + '?since=1'])
    const retry = deviceCard.getByRole('button', { name: 'Повторить' })
    await deviceHead.click()
    await page.route(
      (url) => url.pathname === devicePath,
      (route) => route.fulfill({ json: { ...deviceEnvelope, rev: 1 } }),
      { times: 1 }
    )
    await deviceHead.click()
    await expect(deviceCard.getByText('Свежий снимок')).toBeVisible()
    expect(await page.evaluate(cachedVaults)).toContainEqual(deviceEnvelope)
    await deviceHead.click()
    await page.route(
      (url) => url.pathname === devicePath,
      (route) => route.fulfill({ status: 403 }),
      { times: 1 }
    )
    await deviceHead.click()
    await expect(retry).toBeVisible()
    await page.route(
      (url) => url.pathname === devicePath,
      (route) => route.abort('internetdisconnected'),
      { times: 1 }
    )
    await retry.click()
    await expect(retry).toBeVisible()
    await expect(deviceCard.getByText('Свежий снимок')).toHaveCount(0)
    await retry.click()
    await expect(deviceCard.getByText('Свежий снимок')).toBeVisible()
    expect(requests.splice(0)).toEqual([
      'GET ' + devicePath + '?since=2',
      'GET ' + devicePath + '?since=2',
      'GET ' + devicePath,
      'GET ' + devicePath
    ])
    await deviceHead.click()
    await expect(deviceCard.getByText('Свежий снимок')).toHaveCount(0)

    await pinField.focus()
    await expect(pinField).toHaveAttribute('inputmode', 'text')
    expect(requests.splice(0)).toEqual([`GET ${fixturePinPath}`])
    await pinCard.locator('.fold-head').focus()
    await pinField.focus()
    await pinField.fill(pin)
    await pinField.press('Enter')
    await expect(pinCard.getByText('Старый сейф')).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect(requests.splice(0)).toEqual([`GET ${fixturePinPath}?since=1`])

    await pinCard.getByRole('button', { name: 'Скрыть секреты' }).click()
    await expect(pinCard.getByText('Старый сейф')).toHaveCount(0)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await page.waitForLoadState('networkidle')
    expect(requests.splice(0)).toEqual([])

    legacyEnvelope = {
      rev: 2,
      blob: await seal(legacySession, {
        items: [{ id: 'new', name: 'Обновлённый сейф', value: 'fixture' }]
      })
    }
    await pinField.fill(pin)
    await expect(pinCard.getByText('Обновлённый сейф')).toBeVisible()
    expect(requests.splice(0)).toEqual([`GET ${fixturePinPath}?since=1`])

    await pinCard.getByRole('button', { name: 'Скрыть секреты' }).click()
    holdPinRead = true
    await pinField.fill(pin)
    await expect(pinCard.locator('.vault-placeholder')).toBeVisible()
    const pinHead = pinCard.locator('.fold-head')
    await pinHead.click()
    delayedPin.resolve()
    await page.waitForLoadState('networkidle')
    await expect(pinHead).toHaveAttribute('aria-expanded', 'false')
    await expect(pinCard.getByText('Обновлённый сейф')).toHaveCount(0)
    expect(requests.splice(0)).toEqual([`GET ${fixturePinPath}?since=2`])

    await customPinHead.click()
    await expect(customPinHead).toHaveAttribute('aria-expanded', 'false')
    await checkMobileHeader(page, customPinCard)
    const newPin = '357924'
    pinEnvelope = {
      rev: 2,
      blob: await seal(await newSession(newPin, key), {
        items: [{ id: 'fresh', name: 'Сейф с новым ПИН', value: 'fixture' }]
      })
    }
    await customPinHead.click()
    await expect(customPinCard.locator('.dots i')).toHaveCount(newPin.length)
    expect(requests.splice(0)).toEqual(['GET ' + pinPath + '?since=1'])
    await customPinCard.getByLabel('Пин', { exact: true }).fill(newPin)
    await expect(customPinCard.getByText('Сейф с новым ПИН')).toBeVisible()
    await checkMobileHeader(page, customPinCard)
    expect(requests).toEqual(['GET ' + pinPath + '?since=2'])
    const cached = await page.evaluate(cachedVaults)
    expect(cached).toHaveLength(3)
    expect(cached).toEqual(
      expect.arrayContaining([legacyEnvelope, deviceEnvelope, pinEnvelope])
    )
    await customPinCard.getByRole('button', { name: 'Скрыть секреты' }).click()
    await page.route(
      (url) => url.pathname === pinPath,
      (route) => route.abort('internetdisconnected')
    )
    await customPinCard.getByLabel('Пин', { exact: true }).fill(newPin)
    await expect(customPinCard.getByText('Сейф с новым ПИН')).toBeVisible()
  } finally {
    deviceRead.resolve()
    delayedPin.resolve()
  }
})
