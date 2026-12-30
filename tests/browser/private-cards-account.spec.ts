import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page
} from '@playwright/test'
import { cachedVaults, choose, cookie } from './private-cards-fixture.js'

async function deleteVault(page: Page, card: Locator) {
  await card.getByRole('button', { name: 'Настройки сейфа' }).click()
  await page
    .getByRole('menu', { name: 'Настройки' })
    .getByRole('menuitem', { name: 'Удалить сейф' })
    .click()
}

async function phone(page: Page, card: Locator, raw: string, display: string) {
  await card.getByRole('button', { name: 'Добавить', exact: true }).click()
  const editor = page.getByRole('dialog')
  await editor.getByRole('button', { name: /Номер телефона/ }).click()
  await editor.getByLabel('Название', { exact: true }).fill('Рабочий')
  const value = editor.getByLabel('Номер телефона', { exact: true })
  await value.fill('555')
  await editor.getByRole('button', { name: 'Сохранить' }).click()
  await expect(editor.getByText(/Введи полный номер/)).toBeVisible()
  await value.fill(raw)
  await editor.getByRole('button', { name: 'Сохранить' }).click()
  await expect(card.getByText(display, { exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Показать' })).toHaveCount(0)
}

async function createMarkdownNote(page: Page, list: Locator) {
  await choose(page, 'Markdown-заметка')
  const note = list.getByRole('article')
  const noteText = note.getByRole('textbox')
  await expect(noteText).toBeFocused()
  await noteText.fill('## Контакты\n\n**Важное** <script>alert(1)</script>')
  await note.getByRole('button', { name: 'Сохранить' }).click()
  await expect(
    note.getByRole('button', { name: 'Изменить заметку' })
  ).toBeFocused()
  await expect(note.locator('strong')).toHaveText('Важное')
  await expect(note.locator('script')).toHaveCount(0)
  return note
}

async function createDeviceVault(page: Page, list: Locator) {
  await choose(page, 'Секреты без ПИН-кода')
  const device = list.locator('[data-kind="device"]')
  await expect(device.getByText('Новый сейф', { exact: true })).toBeVisible()
  await expect(device.getByLabel('Название сейфа')).toBeFocused()
  await device.getByLabel('Название сейфа').fill('Рабочий сейф')
  await device.getByRole('button', { name: 'Выбрать иконку и цвет' }).click()
  const deviceDialog = page.getByRole('dialog', {
    name: 'Название, иконка и цвет сейфа'
  })
  await deviceDialog.getByLabel('Поиск иконок').fill('folder')
  await deviceDialog
    .getByRole('button', { name: 'folder', exact: true })
    .click()
  await deviceDialog.getByRole('button', { name: 'Бирюзовый' }).click()
  await deviceDialog.getByRole('button', { name: 'Сохранить' }).click()
  await expect(device.locator('.vc-title')).toHaveText('Рабочий сейф')
  await expect(device).toHaveAttribute('data-color', 'teal')
  const previewIcon = await device.locator('.fold-head .vc-icon').innerHTML()
  await device.getByRole('button', { name: 'Создать' }).click()
  await expect(device.locator('.qr svg')).toBeVisible()
  await expect(
    device.getByRole('button', { name: 'Скопировать ключ' })
  ).toBeFocused()
  const key = await device.locator('.key-side code').innerText()
  await device.getByRole('button', { name: 'Готово' }).click()
  expect(await device.locator('.vc-icon').innerHTML()).toBe(previewIcon)
  await expect(
    device.getByRole('button', { name: 'Добавить', exact: true })
  ).toBeFocused()
  const put = page.waitForRequest(
    (r) => r.method() === 'PUT' && r.url().includes('/api/v1/cards/device/')
  )
  await phone(page, device, '+971 055 142 5390', '+9710551425390')
  const wire = (await put).postData()!
  expect(wire).not.toContain('0551425390')
  expect(wire).not.toContain(key)
  expect(await page.evaluate(cachedVaults)).toEqual([
    { rev: JSON.parse(wire).rev + 1, blob: JSON.parse(wire).blob }
  ])
  const phoneFields = device.getByRole('button', { name: 'Рабочий, полей: 2' })
  await expect(phoneFields).toHaveAttribute('aria-expanded', 'false')
  await phoneFields.click()
  await expect(device.getByText('9710551425390', { exact: true })).toBeVisible()
  await expect(device.getByText('551425390', { exact: true })).toBeVisible()
  for (const [name, expected] of [
    ['Скопировать: Без плюса', '9710551425390'],
    ['Скопировать: Без кода', '551425390'],
    ['Скопировать номер целиком +9710551425390', '+9710551425390']
  ] as const) {
    await device.getByRole('button', { name }).click()
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(expected)
  }
  await expect(
    device.getByRole('button', { name: 'Скрыть секреты' })
  ).toHaveCount(0)
  await device.locator('.fold-head').click()
  await expect(device.getByText('+9710551425390')).toHaveCount(0)
  await page.evaluate((key) => {
    location.hash = 'vault-key=' + key
  }, key)
  await expect(page.getByText('Ключ сохранён на этом устройстве')).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(device.getByText('+9710551425390')).toHaveCount(0)
  const rechecked = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/cards/device/') &&
      response.request().method() === 'GET'
  )
  await device.locator('.fold-head').click()
  expect(await (await rechecked).json()).toEqual({
    rev: JSON.parse(wire).rev + 1,
    unchanged: true
  })
  await expect(device.getByText('+9710551425390')).toBeVisible()
  await expect(
    device.getByRole('button', { name: 'Добавить', exact: true })
  ).toBeFocused()
  return { device, key }
}

async function createAndRenamePinVault(
  page: Page,
  list: Locator,
  note: Locator,
  device: Locator
) {
  await choose(page, 'Секреты с ПИН-кодом')
  const pin = list.locator('[data-kind="pin"]')
  await expect(pin.getByLabel('Название сейфа')).toBeFocused()
  const options = pin.getByRole('button', { name: 'Дополнительные настройки' })
  const separateKey = pin.getByRole('checkbox', {
    name: 'Отдельный ключ устройства'
  })
  await expect(options).toHaveAttribute('aria-expanded', 'false')
  await expect(separateKey).toHaveCount(0)
  await options.click()
  await expect(separateKey).toBeVisible()
  await separateKey.focus()
  await separateKey.press('Space')
  await expect(pin.getByText(/сохрани отдельный ключ/)).toBeVisible()
  await expect(separateKey).toBeFocused()
  await separateKey.uncheck()
  await options.click()
  await pin.getByLabel('Пин', { exact: true }).fill('2468')
  await pin.getByLabel('Ещё раз').fill('2468')
  await pin.getByLabel('Название сейфа').fill('Личный сейф')
  await pin.getByRole('button', { name: 'Выбрать иконку и цвет' }).click()
  const pinDialog = page.getByRole('dialog', {
    name: 'Название, иконка и цвет сейфа'
  })
  await pinDialog.getByLabel('Поиск иконок').fill('key')
  await pinDialog.getByRole('button', { name: 'key', exact: true }).click()
  await pinDialog.getByRole('button', { name: 'Сохранить' }).click()
  await pin.getByRole('button', { name: 'Создать' }).click()
  await phone(page, pin, '+44 20 7946 0018', '+442079460018')
  await page.reload()
  await expect(note.getByRole('heading')).toHaveText('Контакты')
  await expect(note.locator('strong')).toHaveText('Важное')
  await expect(device.locator('.vc-title')).toHaveText('Рабочий сейф')
  await expect(pin.locator('.vc-title')).toHaveText('Личный сейф')
  const folderIcon = await device.locator('.vc-icon').innerHTML()
  const keyIcon = await pin.locator('.vc-icon').innerHTML()
  expect(folderIcon).not.toBe(keyIcon)
  await pin.locator('.fold-head').click()
  await expect(pin).toHaveAttribute('data-open', 'false')
  const pinReads: string[] = []
  page.on('request', (request) => {
    if (
      request.method() === 'GET' &&
      new URL(request.url()).pathname.startsWith('/api/v1/cards/pin/')
    )
      pinReads.push(request.url())
  })
  await page.reload()
  const settings = pin.getByRole('button', { name: 'Настройки сейфа' })
  await expect(settings).toHaveAccessibleName('Настройки сейфа «Личный сейф»')
  await pin.locator('.fold-head').focus()
  await page.keyboard.press('Tab')
  await expect(settings).toBeFocused()
  await page.keyboard.press('ArrowDown')
  const editAppearance = page.getByRole('menuitem', {
    name: 'Название, иконка и цвет'
  })
  await expect(editAppearance).toBeFocused()
  await page.keyboard.press('Enter')
  const appearance = page.getByRole('dialog', {
    name: 'Название, иконка и цвет сейфа'
  })
  await expect(appearance.getByLabel('Название сейфа')).toBeFocused()
  await appearance.getByLabel('Название сейфа').fill('Семейный сейф')
  await appearance.getByLabel('Поиск иконок').fill('folder')
  await appearance.getByRole('button', { name: 'folder', exact: true }).click()
  await appearance.getByRole('button', { name: 'Фиолетовый' }).click()
  await appearance.getByRole('button', { name: 'Сохранить' }).click()
  await expect(pin.locator('.vc-title')).toHaveText('Семейный сейф')
  await expect(pin).toHaveAttribute('data-color', 'purple')
  await expect(settings).toBeFocused()
  await expect(settings).toHaveAccessibleName('Настройки сейфа «Семейный сейф»')
  await expect(pin).toHaveAttribute('data-open', 'false')
  await page.reload()
  await expect(pin.locator('.vc-title')).toHaveText('Семейный сейф')
  await expect(pin).toHaveAttribute('data-color', 'purple')
  await expect(pin).toHaveAttribute('data-open', 'false')
  await expect.poll(() => pin.locator('.vc-icon').innerHTML()).toBe(folderIcon)
  expect(pinReads).toEqual([])
  await expect(pin.getByText('+442079460018')).toHaveCount(0)
  await pin.getByLabel('Пин', { exact: true }).fill('1111')
  await expect(
    page.getByRole('region', { name: 'Уведомления' }).getByText('Неверный пин')
  ).toBeVisible()
  await pin.getByLabel('Пин', { exact: true }).fill('2468')
  await expect(pin.getByText('+442079460018')).toBeVisible()
  await expect(device.getByText('+9710551425390')).toBeVisible()
  return { pin, settings, editAppearance, appearance }
}

async function verifySecondDeviceTransfer(browser: Browser, key: string) {
  const second = await browser.newContext({ ignoreHTTPSErrors: true })
  try {
    await second.addCookies([cookie])
    const other = await second.newPage()
    await other.goto(cookie.url)
    const target = other.locator('[data-kind="device"]')
    await expect(target).toBeVisible()
    if ((await target.getAttribute('data-open')) !== 'true')
      await target.locator('.fold-head').click()
    await expect(target.locator('[data-view="import"]')).toBeVisible()
    await expect(target.getByText('+9710551425390')).toHaveCount(0)
    const legacy = other.locator('[data-kind="pin"]')
    if ((await legacy.getAttribute('data-open')) !== 'true')
      await legacy.locator('.fold-head').click()
    await expect(legacy.locator('[data-view="import"]')).toBeVisible()
    await expect(legacy.getByText(/начать заново/i)).toHaveCount(0)
    // На новом устройстве поля названия появляются при выборе своих ключа и ПИН.
    await choose(other, 'Секреты с ПИН-кодом')
    const draft = other.locator('[data-kind="pin"]').last()
    await draft
      .getByRole('button', { name: 'Дополнительные настройки' })
      .click()
    await draft.getByLabel('Отдельный ключ устройства').press('Space')
    const separatePin = draft.getByLabel('Отдельный ПИН-код')
    await separatePin.press('Space')
    await expect(draft.getByLabel('Название сейфа')).toBeVisible()
    await expect(separatePin).toBeFocused()
    await draft.getByRole('button', { name: 'Отмена' }).click()
    await other.goto(cookie.url + '/#vault-key=' + key)
    await expect(target.getByText('+9710551425390')).toBeVisible()
    await expect(
      other.locator('[data-kind="pin"]').getByText('+442079460018')
    ).toHaveCount(0)
    await expect(other).toHaveURL(cookie.url + '/')
  } finally {
    await second.close()
  }
}

async function verifyDeletions(
  page: Page,
  context: BrowserContext,
  list: Locator,
  note: Locator,
  device: Locator,
  pin: Locator,
  settings: Locator,
  editAppearance: Locator,
  appearance: Locator
) {
  const confirmation = page.getByRole('alertdialog')
  const cancel = confirmation.getByRole('button', { name: 'Отмена' })
  const remove = confirmation.getByRole('button', {
    name: 'Удалить',
    exact: true
  })
  await note.getByRole('button', { name: 'Удалить заметку' }).click()
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(note).toBeVisible()
  await note.getByRole('button', { name: 'Удалить заметку' }).click()
  await remove.click()
  await expect(note).toHaveCount(0)

  const pinCode = confirmation.getByLabel('ПИН-код сейфа')
  const ticking = confirmation.getByRole('button', { name: /^Удалить \(/ })
  for (const [card, number] of [
    [pin, '+442079460018'],
    [device, '+9710551425390']
  ] as const) {
    await card.getByRole('button', { name: 'Удалить', exact: true }).click()
    await expect(pinCode).toHaveCount(0)
    await expect(ticking).toHaveCount(0)
    await expect(cancel).toBeFocused()
    await expect(remove).toBeEnabled()
    await remove.click()
    await expect(card.getByText(number)).toHaveCount(0)
  }
  await pin.getByRole('button', { name: 'Скрыть секреты' }).click()
  const menu = page.getByRole('menu', { name: 'Настройки' })
  await settings.click()
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Название, иконка и цвет'
  ])
  await editAppearance.click()
  await expect(appearance.getByLabel('Название сейфа')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(settings).toBeFocused()
  await pin.getByLabel('Пин', { exact: true }).fill('2468')
  await expect(
    pin.getByRole('button', { name: 'Скрыть секреты' })
  ).toBeVisible()
  await deleteVault(page, pin)
  await expect(pinCode).toHaveCount(0)
  await expect(ticking).toBeDisabled()
  await expect(cancel).toBeFocused()
  // Внешнее сворачивание карточки блокирует сейф даже при открытом диалоге.
  await pin
    .locator('.fold-head')
    .evaluate((button: HTMLButtonElement) => button.click())
  await expect(confirmation).toHaveCount(0)
  await settings.click()
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Название, иконка и цвет'
  ])
  await page.keyboard.press('Escape')
  await pin.getByLabel('Пин', { exact: true }).fill('2468')
  await expect(
    pin.getByRole('button', { name: 'Скрыть секреты' })
  ).toBeVisible()
  await deleteVault(page, pin)
  // Подтверждение не разрешает удалить изменённую с другого устройства версию.
  const writer = await context.newPage()
  await writer.goto('/')
  const remotePin = writer.locator('[data-kind="pin"]')
  await remotePin.getByLabel('Пин', { exact: true }).fill('2468')
  await phone(writer, remotePin, '+44 20 7946 0019', '+442079460019')
  await writer.close()
  await page.bringToFront()
  await expect(pinCode).toHaveCount(0)
  await expect(remove).toBeEnabled({ timeout: 5000 })
  await remove.click()
  await expect(confirmation.getByRole('alert')).toContainText('изменилась')
  await expect(remove).toBeDisabled()
  await cancel.click()
  await deleteVault(page, pin)
  await expect(pin.getByRole('alert')).toContainText('проверь изменения')
  await pin.getByRole('button', { name: 'Скрыть секреты' }).click()
  await pin.getByLabel('Пин', { exact: true }).fill('2468')
  await expect(pin.getByText('+442079460019')).toBeVisible()
  await settings.click()
  await expect(
    menu.getByRole('menuitem', { name: 'Ключ устройства' })
  ).toBeVisible()
  await expect(
    menu.getByRole('menuitem', { name: 'Сменить пин' })
  ).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Удалить сейф' }).click()
  await expect(pinCode).toHaveCount(0)
  await expect(ticking).toBeDisabled()
  await expect(remove).toBeEnabled({ timeout: 5000 })
  const request = page.waitForRequest(
    (r) => r.method() === 'DELETE' && r.url().includes('/api/v1/cards/pin/')
  )
  await remove.click()
  expect(Object.keys((await request).postDataJSON())).toEqual(['rev'])
  await expect(pin).toHaveCount(0)

  await deleteVault(page, device)
  await expect(pinCode).toHaveCount(0)
  await expect(ticking).toBeDisabled()
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(device).toBeVisible()
  await expect(
    device.getByRole('button', { name: 'Настройки сейфа' })
  ).toBeFocused()
  await deleteVault(page, device)
  await expect(ticking).toBeDisabled()
  const width = await ticking.evaluate(
    (button) => getComputedStyle(button).width
  )
  await expect(remove).toBeEnabled({ timeout: 5000 })
  await expect(remove).toHaveCSS('width', width)
  await expect(cancel).toBeFocused()
  await remove.click()
  await expect(device).toHaveCount(0)
  expect(await page.evaluate(cachedVaults)).toEqual([])
  await page.reload()
  await expect(
    list.getByRole('button', { name: 'Добавить карточку' })
  ).toBeVisible()
  await expect(list.locator('[data-vault], article')).toHaveCount(0)
}

test('Карточки аккаунта, номера телефонов и перенос ключа через QR', async ({
  page,
  context,
  browser
}) => {
  await context.addCookies([cookie])
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/')
  const list = page.locator('[data-private-vault]')
  await expect(
    list.getByRole('button', { name: 'Добавить карточку' })
  ).toBeVisible()
  await expect(list.locator('[data-vault], article')).toHaveCount(0)

  const note = await createMarkdownNote(page, list)
  const { device, key } = await createDeviceVault(page, list)
  const { pin, settings, editAppearance, appearance } =
    await createAndRenamePinVault(page, list, note, device)
  await verifySecondDeviceTransfer(browser, key)
  await verifyDeletions(
    page,
    context,
    list,
    note,
    device,
    pin,
    settings,
    editAppearance,
    appearance
  )
})
