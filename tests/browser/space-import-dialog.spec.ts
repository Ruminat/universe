import { expect, test, type Page } from '@playwright/test'
import { setSessionCookie } from './login-fixture.js'
import { spacePageFixture } from './space-page-fixture.js'

const pages = spacePageFixture()

async function openImport(page: Page) {
  await page
    .getByRole('button', { name: 'Настроить страницы через ИИ' })
    .click()
  const dialog = page.getByRole('dialog', {
    name: 'Настройка страниц с ИИ'
  })
  await expect(dialog).toBeVisible()
  return dialog
}

test.beforeEach(async ({ context }) => {
  await setSessionCookie(context, 'universe-browser-fixture-session')
})

test.afterEach(async ({ request }) => {
  await pages.cleanup(request)
})

test('Import dialog closes from the header button and backdrop', async ({
  page
}) => {
  await pages.put(page.request, 'ux-import-home', 'Дом', 'Домашняя страница')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/p/ux-import-home/')
  await expect(page.locator('[data-space-page="ux-import-home"]')).toBeVisible()

  let dialog = await openImport(page)
  await dialog.getByRole('button', { name: 'Закрыть' }).click()
  await expect(dialog).toHaveCount(0)

  dialog = await openImport(page)
  const box = await dialog.boundingBox()
  expect(box).toBeTruthy()
  await page.mouse.click(box!.x + 8, Math.round(box!.y + 24))
  await expect(dialog).toBeVisible()
  await page.mouse.click(4, Math.round(box!.y + 24))
  await expect(dialog).toHaveCount(0)

  dialog = await openImport(page)
  const textarea = dialog.getByLabel('Ответ ИИ (JSON)')
  await textarea.fill('{"pages":[{"title":"Черновик"}]}')
  const area = await textarea.boundingBox()
  expect(area).toBeTruthy()
  await page.mouse.move(area!.x + 24, area!.y + 16)
  await page.mouse.down()
  await page.mouse.move(4, area!.y + 16)
  await page.mouse.up()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Отмена' }).click()
})

test('Import dialog stays open while applying', async ({ page }) => {
  await pages.put(page.request, 'ux-import-busy', 'Дом', 'Домашняя страница')
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/p/ux-import-busy/')
  await expect(page.locator('[data-space-page="ux-import-busy"]')).toBeVisible()

  let release: (() => void) | undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/v1/pages/ux-import-busy', async (route) => {
    if (route.request().method() === 'PUT') await held
    await route.continue()
  })

  const dialog = await openImport(page)
  await dialog
    .getByLabel('Ответ ИИ (JSON)')
    .fill('{"pages":[{"id":"ux-import-busy","title":"Дом обновлён"}]}')
  await dialog.getByRole('button', { name: 'Применить' }).click()
  await expect(dialog.getByRole('button', { name: 'Применяем…' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Закрыть' })).toBeDisabled()
  const box = await dialog.boundingBox()
  await page.mouse.click(8, Math.round((box?.y ?? 40) + 24))
  await expect(dialog).toBeVisible()
  release?.()
  await expect(dialog).toHaveCount(0)
})

test('Applying one new page shows a summary and opens that page', async ({
  page
}) => {
  await pages.put(
    page.request,
    'ux-import-start',
    'Старт',
    'Стартовая страница'
  )
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/p/ux-import-start/')
  await expect(
    page.locator('[data-space-page="ux-import-start"]')
  ).toBeVisible()

  pages.track('ux-import-notes')
  const dialog = await openImport(page)
  await dialog.getByLabel('Ответ ИИ (JSON)').fill(
    JSON.stringify({
      pages: [
        {
          id: 'ux-import-notes',
          title: 'Заметки импорта',
          content: 'Страница после импорта'
        }
      ]
    })
  )
  await dialog.getByRole('button', { name: 'Применить' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.toast-text')).toContainText('Создана 1 страница')
  await expect(page).toHaveURL(/\/p\/ux-import-notes\/$/)
  await expect(
    page.locator('[data-space-page="ux-import-notes"]')
  ).toContainText('Страница после импорта')
  await expect(page.locator('.toast-text')).toContainText('Создана 1 страница')
})

test('Updating a page ignores another tab creating a different page', async ({
  page,
  context
}) => {
  await pages.put(page.request, 'ux-import-home-a', 'Дом', 'Главная страница')
  await pages.put(page.request, 'ux-import-keep-a', 'Альфа', 'Страница А')
  await page.goto('/p/ux-import-keep-a/')
  await expect(
    page.locator('[data-space-page="ux-import-keep-a"]')
  ).toBeVisible()

  const dialog = await openImport(page)
  const other = await context.newPage()
  await pages.put(other.request, 'ux-import-other-b', 'Бета', 'Страница Б')
  await other.close()

  await dialog
    .getByLabel('Ответ ИИ (JSON)')
    .fill('{"pages":[{"id":"ux-import-keep-a","title":"Альфа обновлена"}]}')
  await dialog.getByRole('button', { name: 'Применить' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.toast-text')).toContainText(
    'Обновлена 1 страница'
  )
  await expect(page.locator('.toast-text')).not.toContainText('Создана')
  await expect(page).toHaveURL(/\/p\/ux-import-keep-a\/$/)
})

test('Import reports an update when the same page appears during save', async ({
  page
}) => {
  await pages.put(page.request, 'ux-import-race-home', 'Дом', 'Главная')
  await pages.put(page.request, 'ux-import-race-start', 'Старт', 'Текущая')
  await page.goto('/p/ux-import-race-start/')
  await expect(
    page.locator('[data-space-page="ux-import-race-start"]')
  ).toBeVisible()

  pages.track('ux-import-race-page')
  let release: (() => void) | undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/v1/pages/ux-import-race-page', async (route) => {
    if (route.request().method() === 'PUT') await held
    await route.continue()
  })

  const dialog = await openImport(page)
  await dialog.getByLabel('Ответ ИИ (JSON)').fill(
    JSON.stringify({
      pages: [
        {
          id: 'ux-import-race-page',
          title: 'Гонка импорта',
          content: 'Страница после гонки'
        }
      ]
    })
  )
  await dialog.getByRole('button', { name: 'Применить' }).click()
  await expect(dialog.getByRole('button', { name: 'Применяем…' })).toBeVisible()
  await pages.put(
    page.request,
    'ux-import-race-page',
    'Чужая запись',
    'Создана параллельно'
  )
  release?.()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.toast-text')).toContainText(
    'Обновлена 1 страница'
  )
  await expect(page.locator('.toast-text')).not.toContainText('Создана')
  await expect(page).toHaveURL(/\/p\/ux-import-race-start\/$/)
})

test('Deleting the current page leaves it after import', async ({ page }) => {
  await pages.put(page.request, 'ux-import-keep', 'Старт', 'Стартовая страница')
  await pages.put(
    page.request,
    'ux-import-drop',
    'Черновик',
    'Страница на удаление'
  )
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/p/ux-import-drop/')
  await expect(page.locator('[data-space-page="ux-import-drop"]')).toBeVisible()

  const dialog = await openImport(page)
  await dialog
    .getByLabel('Ответ ИИ (JSON)')
    .fill('{"deletePages":["ux-import-drop"]}')
  await dialog.getByLabel('Подтверждаю удаление указанных элементов').check()
  await dialog.getByRole('button', { name: 'Применить' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.toast-text')).toContainText('Удалена 1 страница')
  await expect(page).not.toHaveURL(/\/p\/ux-import-drop\/$/)
  await expect(page.locator('[data-space-page="ux-import-drop"]')).toHaveCount(
    0
  )
})
