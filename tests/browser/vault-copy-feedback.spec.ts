import { expect, test } from '@playwright/test'
import { newDeviceKey, newSession, seal } from '../../apps/web/src/lib/vault.js'
import { addSessionCookie } from './session-fixture.js'
import { summaryEndpoint } from './summary-fixture.js'

test('Завершение копирования после автоблокировки сохраняет причину блокировки', async ({
  context,
  page
}) => {
  const id = 'aa00445566778899aabbccddeeff0011'
  const pin = '0147'
  const device = newDeviceKey()
  const session = await newSession(pin, device)
  const blob = await seal(session, {
    items: [{ id: 'example', name: 'Тестовая запись', value: 'fixture' }]
  })
  await addSessionCookie(context)
  await page.addInitScript((key) => {
    localStorage.setItem('universe:vault-device', key)
    navigator.clipboard.writeText = () =>
      new Promise<void>((resolve, reject) => {
        window.addEventListener(
          'finish-copy',
          (event) => {
            if (event instanceof CustomEvent && event.detail) resolve()
            else reject(new Error('Буфер недоступен'))
          },
          { once: true }
        )
      })
  }, device)

  await page.route('**/api/state', (route) =>
    route.fulfill({ json: { [id]: true } })
  )
  await page.route(summaryEndpoint, (route) =>
    route.fulfill({
      json: {
        version: 'vault-copy-feedback-v1',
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
      json: [{ id, kind: 'pin', name: 'Личный', dk: session.dk, rev: 1 }]
    })
  )
  await page.route(
    (url) => url.pathname === `/api/v1/cards/pin/${id}`,
    (route) => route.fulfill({ json: { rev: 1, blob } })
  )

  await page.clock.install()
  await page.goto('/')
  const fold = page.locator(`[data-fold="${id}"]`)
  const reason = page.getByText('Секреты скрыты: 5 минут без действий', {
    exact: true
  })

  for (const succeeded of [true, false]) {
    await fold.getByLabel('Пин', { exact: true }).fill(pin)
    await expect(fold.getByText('Тестовая запись')).toBeVisible()
    await fold.getByRole('button', { name: 'Скопировать', exact: true }).click()
    await page.clock.fastForward(5 * 60_000 + 5_000)
    await expect(fold.locator('[data-view="locked"]')).toBeAttached()
    await expect(reason).toBeVisible()
    await page.evaluate((detail) => {
      window.dispatchEvent(new CustomEvent('finish-copy', { detail }))
    }, succeeded)
    await expect(reason).toBeVisible()
    await expect(
      page.getByText(/^(Скопировано|Не получилось скопировать)$/)
    ).toHaveCount(0)
    await reason
      .locator('..')
      .getByRole('button', { name: 'Закрыть уведомление' })
      .click()
  }
})
