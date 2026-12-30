import { expect, test } from './fixture.js'

for (const [platform, modifier] of [
  ['Linux x86_64', 'Control'],
  ['MacIntel', 'Meta']
] as const) {
  test(`Горячие клавиши редакторов секретов и групп (${platform})`, async ({
    page
  }) => {
    await page.addInitScript((platform) => {
      Object.defineProperty(navigator, 'platform', { value: platform })
    }, platform)
    await page.goto('/__ui/vault-editors')

    await test.step('Переименование группы', async () => {
      await page.getByRole('button', { name: 'Группы', exact: true }).click()
      const groups = page.getByRole('dialog', { name: 'Группы' })
      const folder = groups.getByRole('row', { name: /^Группа Папка,/ })
      await folder.press('F2')
      const rename = groups.getByRole('textbox', { name: 'Название группы' })
      await expect(rename).toBeFocused()
      await rename.fill('Новая папка')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('Shift+ArrowLeft')
      await expect(rename).toBeFocused()
      expect(
        await rename.evaluate((el: HTMLInputElement) => [
          el.selectionStart,
          el.selectionEnd
        ])
      ).toEqual([9, 10])
      await page.keyboard.press('ArrowRight')
      for (const key of ['Escape', 'Enter', `${modifier}+k`]) {
        await page.keyboard.press(key)
        await expect(rename).toBeFocused()
      }
      await expect(rename).toHaveValue('Новая папка')
      await expect(folder).toHaveAttribute('aria-expanded', 'true')
      await page.keyboard.press('Tab')
      const renamed = groups.getByRole('row', { name: /^Группа Новая папка,/ })
      await expect(rename).toHaveCount(0)
      await renamed.press(`${modifier}+z`)
      await expect(folder).toBeVisible()

      await folder.press('F2')
      await rename.fill('Сохранённая папка')
      const saved = page.locator('output[aria-label="Сохранённая группа"]')
      await expect(saved).toBeEmpty()
      await page.keyboard.press(`${modifier}+Enter`)
      await expect(groups).toBeHidden()
      await expect(saved).toHaveText('Сохранённая папка')
    })

    await test.step('Редактирование секрета', async () => {
      await page.getByRole('button', { name: 'Добавить', exact: true }).click()
      const editor = page.getByRole('dialog', { name: /^Новый секрет/ })
      await editor.getByRole('button', { name: /^Аккаунт/ }).click()
      const name = editor.getByRole('textbox', {
        name: 'Название',
        exact: true
      })
      await expect(name).toBeFocused()
      await editor
        .getByRole('textbox', { name: 'Пароль', exact: true })
        .fill('пример')
      await name.fill('Тестовый секрет')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('Shift+ArrowLeft')
      await expect(name).toBeFocused()
      expect(
        await name.evaluate((el: HTMLInputElement) => [
          el.selectionStart,
          el.selectionEnd
        ])
      ).toEqual([13, 14])
      await page.keyboard.press('ArrowRight')
      for (const key of ['Enter', 'Escape', `${modifier}+k`]) {
        await page.keyboard.press(key)
        await expect(name).toBeFocused()
      }
      expect(
        await name.evaluate((el, isMac) => {
          const options = {
            bubbles: true,
            cancelable: true,
            ctrlKey: !isMac,
            metaKey: isMac
          }
          const ime = new KeyboardEvent('keydown', { ...options, key: 'Enter' })
          Object.defineProperty(ime, 'keyCode', { value: 229 })
          const search = new KeyboardEvent('keydown', {
            ...options,
            key: 'k',
            code: 'KeyK'
          })
          el.dispatchEvent(ime)
          el.dispatchEvent(search)
          return {
            imeBlocked: ime.defaultPrevented,
            searchBlocked: search.defaultPrevented
          }
        }, modifier === 'Meta')
      ).toEqual({ imeBlocked: false, searchBlocked: true })
      await expect(name).toBeFocused()

      const firstFieldName = editor.getByRole('textbox', {
        name: 'Название поля 1'
      })
      const value = editor.getByRole('textbox', { name: 'Значение: Логин' })
      await value.fill('строка')
      await page.keyboard.press('Enter')
      await page.keyboard.press('Alt+ArrowDown')
      await expect(value).toBeFocused()
      await expect(value).toHaveValue('строка\n')
      await expect(firstFieldName).toHaveValue('Логин')
      await editor
        .getByRole('button', { name: 'Скрывать точками: Логин' })
        .press('Alt+ArrowDown')
      await expect(
        editor.getByRole('textbox', { name: 'Название поля 2' })
      ).toHaveValue('Логин')
      await name.focus()
      const saved = page.locator('output[aria-label="Сохранённый секрет"]')
      await expect(saved).toBeEmpty()
      await page.keyboard.press(`${modifier}+Enter`)
      await expect(editor).toBeHidden()
      await expect(saved).toHaveText('Тестовый секрет')
    })
  })
}
