import { expect, test, type Page } from '@playwright/test'
import { setSessionCookie } from './login-fixture.js'
import { spacePageFixture } from './space-page-fixture.js'

const pages = spacePageFixture()

async function openCardPage(page: Page, id: string) {
  await pages.put(
    page.request,
    id,
    'Оформление',
    '## Заметки\n\nТекст карточки'
  )
  await page.goto(`/p/${id}/`)
  await expect(page.locator(`[data-space-page="${id}"]`)).toBeVisible()
}

test.beforeEach(async ({ context }) => {
  await setSessionCookie(context, 'universe-browser-fixture-session')
})

test.afterEach(async ({ request }) => {
  await pages.cleanup(request)
})

test('Icon search Enter keeps the appearance dialog open', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openCardPage(page, 'ux-appear-enter')
  await page.getByRole('button', { name: 'Настроить «Заметки»' }).click()
  const dialog = page.getByRole('dialog', {
    name: 'Название, иконка и цвет'
  })
  await expect(dialog).toBeVisible()
  const search = dialog.getByLabel('Поиск иконок')
  await search.fill('heart')
  await search.press('Enter')
  await expect(dialog).toBeVisible()
  await expect(search).toHaveValue('heart')
})

test('Opened dialog pins the selected icon and restores focus', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openCardPage(page, 'ux-appear-pin')
  const opener = page.getByRole('button', { name: 'Настроить «Заметки»' })
  await opener.click()
  const dialog = page.getByRole('dialog', {
    name: 'Название, иконка и цвет'
  })
  await dialog.getByLabel('Поиск иконок').fill('arrows down up')
  await dialog
    .getByRole('button', { name: 'arrows-down-up', exact: true })
    .click()
  await dialog.getByRole('button', { name: 'Сохранить' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()

  await opener.click()
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.card-icon-option').first()).toHaveAttribute(
    'aria-label',
    'arrows-down-up'
  )
  await expect(
    dialog.getByRole('button', { name: 'arrows-down-up', exact: true })
  ).toHaveCount(1)

  await dialog.getByLabel('Название').fill('Список')
  await dialog.getByRole('button', { name: 'Сохранить' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: 'Настроить «Список»' })
  ).toBeFocused()
})

test('Cancel restores focus when the opener click did not focus the button', async ({
  page
}) => {
  await openCardPage(page, 'ux-appear-focus')
  const opener = page.getByRole('button', { name: 'Настроить «Заметки»' })
  await opener.evaluate((button) => {
    button.addEventListener('mousedown', (event) => event.preventDefault(), {
      once: true
    })
  })
  await opener.click()
  const dialog = page.getByRole('dialog', {
    name: 'Название, иконка и цвет'
  })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Отмена' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
})
