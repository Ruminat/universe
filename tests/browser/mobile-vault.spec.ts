import { fixturePinId, fixturePinPath } from './card-fixture.js'
import {
  fixtureSession,
  origin,
  otherSession,
  setSessionCookie,
  useFixtureSession
} from './mobile-fixture.js'
import { expect, test } from '@playwright/test'
import { summaryEndpoint } from './summary-fixture.js'
import { newDeviceKey, newSession, seal } from '../../apps/web/src/lib/vault.js'

useFixtureSession()

test('Vault сохраняет шифротекст, запирается при сворачивании и сохраняет черновик', async ({
  page
}) => {
  await page.goto('/')
  const fold = page.locator('[data-kind="pin"]')
  const head = fold.locator('.fold-head')
  await expect(page.locator('.status-sync')).toHaveAttribute('data-sync', 'ok')
  await page.getByRole('button', { name: 'Добавить карточку' }).click()
  await page.getByRole('menuitem', { name: 'Секреты с ПИН-кодом' }).click()
  await expect(fold.locator('[data-view="setup"]')).toBeAttached()
  await fold.getByLabel('Пин', { exact: true }).fill('2468')
  await fold.getByLabel('Ещё раз', { exact: true }).fill('2468')
  const saved = page.waitForResponse(
    (r) =>
      r.request().method() === 'PUT' &&
      new URL(r.url()).pathname.startsWith('/api/v1/cards/pin/')
  )
  await fold.getByRole('button', { name: 'Создать' }).click()
  const created = await saved
  expect(created.ok()).toBe(true)
  const endpoint = new URL(created.url()).pathname
  await fold.getByRole('button', { name: 'Готово' }).click()
  await expect(fold.locator('[data-view="open"]')).toBeAttached()
  await head.click()
  await expect(fold.locator('[data-view="locked"]')).toBeAttached()
  await head.click()
  await fold.getByLabel('Пин', { exact: true }).fill('2468')
  await expect(fold.locator('[data-view="open"]')).toBeAttached()

  await fold.getByRole('button', { name: 'Добавить', exact: true }).click()
  const editor = page.getByRole('dialog')
  await editor.getByRole('button', { name: /Свои поля/ }).click()
  const name = editor.getByLabel('Название', { exact: true })
  await name.fill('Тестовый черновик')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(name).toHaveValue('Тестовый черновик')
  await page.reload()
  await expect(page.locator('[data-universe-content]')).toHaveAttribute(
    'data-content-state',
    'ready'
  )

  const session = await page.request.get('/api/login/session')
  const { context: pinned } = await session.json()
  const headers = { 'X-Universe-Session': pinned }
  const vault = await page.request.get(endpoint, { headers })
  const { rev } = await vault.json()
  const deleted = await page.request.delete(endpoint, {
    headers: { ...headers, Origin: origin },
    data: { rev }
  })
  expect(deleted.ok()).toBe(true)
})

test('Прежний ключ Vault переносится только в аккаунт владельца', async ({
  context,
  page
}) => {
  const device = newDeviceKey()
  const pin = '1357'
  const name = 'Запись из прежнего Vault'
  const blob = await seal(await newSession(pin, device), {
    items: [{ id: 'legacy-synthetic', name, value: 'fixture' }]
  })
  const session = await page.request.get('/api/login/session')
  expect(session.ok()).toBe(true)
  const { context: pinned, userId: owner } = (await session.json()) as {
    context: string
    userId: string
  }
  const headers = { 'X-Universe-Session': pinned }
  const vault = await page.request.get(fixturePinPath, { headers })
  expect(vault.ok()).toBe(true)
  const { rev } = (await vault.json()) as { rev: number }
  const saved = await page.request.put(fixturePinPath, {
    headers: { ...headers, Origin: origin },
    data: { rev, blob }
  })
  expect(saved.ok()).toBe(true)
  await page.route('**/api/state', (route) =>
    route.fulfill({ json: { [fixturePinId]: true } })
  )

  const switchAccount = async (value: string) => {
    await setSessionCookie(context, value)
    await page.goto('/')
  }
  await page.addInitScript((legacy) => {
    if (!sessionStorage.getItem('vault-fixture-initialized')) {
      localStorage.setItem('universe:vault-device', legacy)
      sessionStorage.setItem('vault-fixture-initialized', '1')
    }
  }, device)
  const fold = page.locator(`[data-fold="${fixturePinId}"]`)
  await switchAccount(otherSession)
  await expect(
    page.getByRole('button', { name: 'Добавить карточку' })
  ).toBeVisible()
  await expect(fold).toHaveCount(0)
  expect(
    await page.evaluate(() => localStorage.getItem('universe:vault-device'))
  ).toBe(device)
  await switchAccount(fixtureSession)
  await expect(fold.locator('[data-view="locked"]')).toBeAttached()
  await fold.getByLabel('Пин', { exact: true }).fill(pin)
  await expect(fold.getByText(name, { exact: true })).toBeVisible()
  expect(
    await page.evaluate(
      (id) => localStorage.getItem(`universe:vault-device.${id}`),
      owner
    )
  ).toBe(device)
  expect(
    await page.evaluate(() => localStorage.getItem('universe:vault-device'))
  ).toBeNull()
  const { rev: savedRevision } = await saved.json()
  const removed = await page.request.delete(fixturePinPath, {
    headers: { ...headers, Origin: origin },
    data: { rev: savedRevision }
  })
  expect(removed.ok()).toBe(true)
})

test('Перенесённый сейф открывается прежним ключом без запроса по старому адресу', async ({
  page
}) => {
  const id = 'aa00445566778899aabbccddeeff0011'
  const device = newDeviceKey()
  const pin = '0147'
  const session = await newSession(pin, device)
  const blob = await seal(session, {
    items: [{ id: 'moved', name: 'Перенесённая запись', value: 'fixture' }]
  })
  const { context } = await (
    await page.request.get('/api/login/session')
  ).json()
  const database = 'universe-cards.' + context
  const oldKey = 'universe-vault/api/vault'
  // Simulate a browser that skipped the compatibility release.
  await page.route('**/cache-primer', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
  )
  await page.goto('/cache-primer')
  await page.evaluate(
    ({ database, oldKey, blob, device }) => {
      localStorage.setItem('universe:vault-device', device)
      return new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open(database, 1)
        opening.onupgradeneeded = () => {
          opening.result
            .createObjectStore('records')
            .createIndex('writtenAt', 'writtenAt')
        }
        opening.onerror = () => reject(opening.error)
        opening.onsuccess = () => {
          const db = opening.result
          const tx = db.transaction('records', 'readwrite')
          tx.objectStore('records').put(
            { body: { rev: 7, blob }, writtenAt: 1 },
            oldKey
          )
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onabort = () => reject(tx.error)
        }
      })
    },
    { database, oldKey, blob, device }
  )
  await page.route('**/api/state', (route) =>
    route.fulfill({ json: { [id]: true } })
  )
  await page.route(summaryEndpoint, (route) =>
    route.fulfill({
      json: {
        version: 'moved-vault-v1',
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
      json: [{ id, kind: 'pin', name: 'Личный', dk: session.dk, rev: 7 }]
    })
  )
  await page.route(
    (url) => url.pathname === '/api/v1/cards/pin/' + id,
    (route) => route.fulfill({ json: { rev: 7, blob } })
  )
  const oldRequests: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/vault')
      oldRequests.push(request.url())
  })
  await page.goto('/')
  const fold = page.locator(`[data-fold="${id}"]`)
  await expect(fold).toHaveAttribute('data-open', 'true')
  await expect(fold.locator('.vc-title')).toHaveText('Личный')
  await fold.getByLabel('Пин', { exact: true }).fill(pin)
  await expect(fold.getByText('Перенесённая запись')).toBeVisible()
  expect(oldRequests).toEqual([])
  await expect
    .poll(() =>
      page.evaluate(
        ({ database, oldKey }) =>
          new Promise<boolean>((resolve, reject) => {
            const opening = indexedDB.open(database)
            opening.onerror = () => reject(opening.error)
            opening.onsuccess = () => {
              const db = opening.result
              const request = db
                .transaction('records')
                .objectStore('records')
                .get(oldKey)
              request.onsuccess = () => resolve(request.result === undefined)
              request.onerror = () => reject(request.error)
              db.close()
            }
          }),
        { database, oldKey }
      )
    )
    .toBe(true)
})
