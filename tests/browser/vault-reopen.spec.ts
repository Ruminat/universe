import { expect, test } from '@playwright/test'
import { newDeviceKey, newSession, seal } from '../../apps/web/src/lib/vault.js'

test('Повторное открытие учитывает смену ПИН и удаление сейфа на другом устройстве', async ({
  page,
  context,
  request
}) => {
  const origin = 'https://localhost:14321'
  await context.addCookies([
    {
      name: '__Host-universe',
      value: 'universe-browser-fixture-session',
      url: origin,
      secure: true,
      httpOnly: true,
      sameSite: 'Strict'
    }
  ])
  const remote = { Cookie: '__Host-universe=universe-browser-second-device' }
  const session = await request.get('/api/login/session', { headers: remote })
  const { context: pinned, userId } = await session.json()
  const headers = { ...remote, Origin: origin, 'X-Universe-Session': pinned }
  const id = crypto.randomUUID().replaceAll('-', '')
  const path = '/api/v1/cards/pin/' + id
  const key = newDeviceKey()
  await page.addInitScript(
    ({ userId, key }) =>
      localStorage.setItem('universe:vault-device.' + userId, key),
    { userId, key }
  )
  const save = async (rev: number, pin: string) => {
    const blob = await seal(await newSession(pin, key), {
      items: [{ id: 'one', name: 'Личная запись', value: 'fixture' }]
    })
    const response = await request.put(path + '?separatePin=1&separateKey=1', {
      headers,
      data: { rev, blob }
    })
    expect(response.ok()).toBe(true)
  }
  await save(0, '3579')
  await page.goto('/')
  const card = page.locator(`[data-fold="${id}"]`)
  const input = card.getByLabel('Пин', { exact: true })
  const item = card.getByText('Личная запись')
  const lock = card.getByRole('button', { name: 'Скрыть секреты' })
  await input.fill('3579')
  await expect(item).toBeVisible()
  await lock.click()

  await save(1, '2468')
  await input.fill('3579')
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect(item).toHaveCount(0)
  await input.fill('2468')
  await expect(item).toBeVisible()
  await lock.click()

  const deleted = await request.delete(path, { headers, data: { rev: 2 } })
  expect(deleted.ok()).toBe(true)
  await input.fill('2468')
  await expect(page.getByText(/Карточка не найдена/)).toBeVisible()
  await expect(item).toHaveCount(0)
})
