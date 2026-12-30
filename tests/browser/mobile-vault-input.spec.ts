import { fixturePinId, fixturePinPath } from './card-fixture.js'
import { useFixtureSession } from './mobile-fixture.js'
import { expect, test } from '@playwright/test'
import { summaryEndpoint } from './summary-fixture.js'
import {
  newDeviceKey,
  newSession,
  reopen,
  seal
} from '../../apps/web/src/lib/vault.js'

useFixtureSession()

test('Vault сохраняет группу и секрет, не открывая поиск при вводе', async ({
  page
}) => {
  const pin = '3579'
  const device = newDeviceKey()
  const session = await newSession(pin, device)
  let blob = await seal(session, {
    items: [
      {
        id: 'folder',
        name: 'Папка',
        items: [{ id: 'child', name: 'Вложенная папка', items: [] }]
      }
    ]
  })
  const { userId } = await (await page.request.get('/api/login/session')).json()
  await page.addInitScript(
    ({ key, device }) => {
      Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64' })
      localStorage.setItem(key, device)
    },
    { key: 'universe:vault-device.' + userId, device }
  )
  let saves = 0
  await page.route(summaryEndpoint, (route) =>
    route.fulfill({
      json: {
        version: 'vault-input-v1',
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
      json: [{ id: fixturePinId, kind: 'pin', dk: JSON.parse(blob).dk }]
    })
  )
  await page.route(
    (url) => url.pathname === fixturePinPath,
    (route) => {
      if (route.request().method() === 'PUT') {
        blob = route.request().postDataJSON().blob
        saves++
        return route.fulfill({ json: { rev: 1 + saves } })
      }
      return route.fulfill({ json: { rev: 1 + saves, blob } })
    }
  )
  await page.route('**/api/state', (route) =>
    route.fulfill({ json: { [fixturePinId]: true } })
  )
  await page.goto('/')
  const vault = page.locator('[data-private-vault]')
  await vault.getByLabel('Пин', { exact: true }).fill(pin)
  const groupsButton = vault.getByRole('button', {
    name: 'Группы',
    exact: true
  })

  const search = page.locator('dialog[data-search]')
  await groupsButton.press('Control+k')
  await expect(search).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(search).toBeHidden()

  await groupsButton.click()
  const groups = page.getByRole('dialog', { name: 'Группы' })
  await groups.getByRole('row', { name: /^Группа Папка,/ }).press('F2')
  const rename = groups.getByRole('textbox', { name: 'Название группы' })
  await rename.fill('Сохранённая папка')
  for (const key of ['Control+k', 'Meta+k']) {
    await page.keyboard.press(key)
    await expect(search).toBeHidden()
    await expect(rename).toBeFocused()
  }
  await page.keyboard.press('Control+Enter')
  await expect(groups).toBeHidden()
  expect(saves).toBe(1)
  expect((await reopen(blob, session))?.items[0]?.name).toBe(
    'Сохранённая папка'
  )

  await vault.getByRole('button', { name: 'Добавить', exact: true }).click()
  const editor = page.getByRole('dialog', { name: /^Новый секрет/ })
  await editor.getByRole('button', { name: /^Аккаунт/ }).click()
  const name = editor.getByRole('textbox', { name: 'Название', exact: true })
  await editor
    .getByRole('textbox', { name: 'Пароль', exact: true })
    .fill('пример')
  await editor
    .getByRole('textbox', { name: 'Значение: Логин' })
    .fill('пример-имя')
  await name.fill('Тестовый секрет')
  for (const key of ['Control+k', 'Meta+k']) {
    await page.keyboard.press(key)
    await expect(search).toBeHidden()
    await expect(name).toBeFocused()
  }
  await page.keyboard.press('Control+Enter')
  await expect(editor).toBeHidden()
  expect(saves).toBe(2)
  const saved = (await reopen(blob, session))?.items.find(
    (item) => item.name === 'Тестовый секрет'
  )
  expect(saved).toMatchObject({
    value: 'пример',
    fields: [{ name: 'Логин', value: 'пример-имя' }]
  })
})
