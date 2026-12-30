import { expect, test } from '@playwright/test'
import { choose, cookie } from './private-cards-fixture.js'

test.afterEach(async ({ page, context }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await context.addCookies([cookie])
  await page.goto('/')
  const list = page.locator('[data-private-vault]')
  await expect(
    list.getByRole('button', { name: 'Добавить карточку' })
  ).toBeVisible()
  await expect(list.getByText('Загружаем карточку…')).toHaveCount(0)
  const notes = list.getByRole('article', { name: 'Markdown-заметка' })
  const remove = page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Удалить', exact: true })
  while ((await notes.count()) > 0) {
    const count = await notes.count()
    await notes.last().getByRole('button', { name: 'Удалить заметку' }).click()
    await remove.click()
    await expect(notes).toHaveCount(count - 1)
  }
})

test('повторное сохранение заметки после конфликта записывает текст из редактора', async ({
  page,
  context
}) => {
  await context.addCookies([cookie])
  await page.goto('/')
  const list = page.locator('[data-private-vault]')
  await expect(
    list.getByRole('button', { name: 'Добавить карточку' })
  ).toBeVisible()
  // Кнопка появляется вместе со списком, а тело заметки догружается отдельно.
  await expect(list.getByText('Загружаем карточку…')).toHaveCount(0)
  const articles = list.getByRole('article')
  const index = await articles.count()
  await choose(page, 'Markdown-заметка')
  const note = articles.nth(index)
  await note.getByRole('textbox').fill('Первая версия')
  await note.getByRole('button', { name: 'Сохранить' }).click()
  await expect(note.getByText('Первая версия')).toBeVisible()

  const other = await context.newPage()
  await other.goto('/')
  const remote = other
    .locator('[data-private-vault]')
    .getByRole('article')
    .nth(index)
  await remote.getByRole('button', { name: 'Изменить заметку' }).click()
  await remote.getByRole('textbox').fill('Версия из другой вкладки')
  await remote.getByRole('button', { name: 'Сохранить' }).click()
  await expect(remote.getByText('Версия из другой вкладки')).toBeVisible()

  await note.getByRole('button', { name: 'Изменить заметку' }).click()
  await expect(note.getByRole('textbox')).toBeFocused()
  await note.getByRole('textbox').fill('Моя правка')
  await note.getByRole('button', { name: 'Сохранить' }).click()
  await expect(note.getByRole('alert')).toContainText('изменилась')
  await expect(note.getByRole('textbox')).toHaveValue('Моя правка')
  await note.getByRole('button', { name: 'Сохранить' }).click()
  await expect(note.getByText('Моя правка')).toBeVisible()
  await other.reload()
  await expect(remote.getByText('Моя правка')).toBeVisible()
})

test('отмена после конфликта убирает предупреждение и возвращает версию с сервера', async ({
  page,
  context
}) => {
  await context.addCookies([cookie])
  await page.goto('/')
  await choose(page, 'Markdown-заметка')
  const note = page.getByRole('article', { name: 'Markdown-заметка' }).last()
  await note.getByRole('textbox').fill('Исходный текст')
  await note.getByRole('button', { name: 'Сохранить' }).click()
  await expect(note.getByText('Исходный текст')).toBeVisible()

  await page.route('**/api/v1/cards/markdown/*', (route) =>
    route.fulfill({ status: 409, json: { rev: 2, blob: 'Версия с сервера' } })
  )
  await note.getByRole('button', { name: 'Изменить заметку' }).click()
  await note.getByRole('textbox').fill('Мои правки')
  await note.getByRole('button', { name: 'Сохранить' }).click()
  await expect(note.getByRole('alert')).toContainText('правки пока в редакторе')
  await expect(note.getByRole('textbox')).toHaveValue('Мои правки')
  await note.getByRole('button', { name: 'Отмена' }).click()
  await expect(note.getByRole('alert')).toHaveCount(0)
  await expect(note.getByText('Версия с сервера')).toBeVisible()
  await note.getByRole('button', { name: 'Изменить заметку' }).click()
  await expect(note.getByRole('textbox')).toHaveValue('Версия с сервера')
  await expect(note.getByRole('alert')).toHaveCount(0)
})

test('у заметки можно изменить название, иконку и цвет', async ({
  page,
  context
}) => {
  await context.addCookies([cookie])
  await page.goto('/')
  await choose(page, 'Markdown-заметка')
  const note = page.getByRole('article', { name: 'Markdown-заметка' }).last()
  await note.getByRole('textbox').fill('Список покупок')
  await note.getByRole('button', { name: 'Сохранить' }).click()
  await expect(note.getByText('Список покупок')).toBeVisible()

  await note.getByRole('button', { name: 'Настроить «Заметка»' }).click()
  const dialog = page.getByRole('dialog', {
    name: 'Название, иконка и цвет заметки'
  })
  await dialog.getByLabel('Название заметки').fill('Покупки')
  await dialog.getByRole('button', { name: 'Зелёный' }).click()
  await dialog.getByLabel('Поиск иконок').fill('basket')
  await dialog.getByRole('button', { name: 'basket', exact: true }).click()
  await dialog.getByRole('button', { name: 'Сохранить' }).click()

  const renamed = page.getByRole('article', { name: 'Покупки' })
  await expect(renamed.locator('.note-title')).toHaveText('Покупки')
  await expect(renamed).toHaveAttribute('data-color', 'green')
  await expect(renamed.locator('.note-icon')).toBeVisible()

  await page.reload()
  const reloaded = page.getByRole('article', { name: 'Покупки' })
  await expect(reloaded.locator('.note-title')).toHaveText('Покупки')
  await expect(reloaded).toHaveAttribute('data-color', 'green')
  await expect(reloaded.locator('.note-icon')).toBeVisible()

  await reloaded.getByRole('button', { name: 'Удалить заметку' }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Удалить', exact: true })
    .click()
  await expect(reloaded).toHaveCount(0)
})
