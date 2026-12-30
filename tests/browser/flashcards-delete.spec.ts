import { expect, test } from '@playwright/test'
import {
  addSessionCookie,
  desktopDevice,
  first,
  mockQueue,
  second,
  start
} from './flashcards-fixture.js'

test.beforeEach(async ({ context }) => {
  await addSessionCookie(context)
})

test.describe('desktop', () => {
  test.use(desktopDevice)

  test('D then Enter deletes the current card and focuses the next one', async ({
    page
  }) => {
    let queue = [first, second]
    await mockQueue(page, () => queue)
    const deleted: string[] = []
    let failed = false
    await page.route(/\/api\/v1\/flashcards\/\d+$/, async (route) => {
      const request = route.request()
      expect(request.method()).toBe('DELETE')
      const id = new URL(request.url()).pathname.split('/').pop()
      if (id === '1' && !failed) {
        failed = true
        return route.fulfill({ status: 503 })
      }
      if (!id) throw new Error('Missing card ID')
      deleted.push(id)
      queue = queue.filter((card) => String(card.id) !== id)
      await route.fulfill({ status: 204 })
    })
    await start(page)

    const dialog = page.getByRole('dialog', { name: 'Удалить карточку?' })
    await page.getByRole('button', { name: 'Колоды', exact: true }).focus()
    await page.keyboard.press('d')
    await expect(dialog).toBeHidden()
    await page.getByRole('heading', { name: first.front }).click()
    await page.keyboard.press('d')
    await expect(dialog).toContainText(first.front)
    await expect(dialog.getByRole('button', { name: 'Удалить' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    expect(deleted).toEqual([])

    await page.keyboard.press('d')
    await page.keyboard.press('Enter')
    await expect(dialog.getByRole('alert')).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(
      page.getByRole('heading', { name: second.front })
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Показать ответ' })
    ).toBeFocused()
    await expect(page.getByText('Осталось · 1')).toBeVisible()

    await page.getByRole('button', { name: 'Удалить карточку' }).click()
    await expect(dialog).toContainText(second.front)
    await dialog.getByRole('button', { name: 'Удалить', exact: true }).click()
    await expect(
      page.getByRole('heading', { name: 'Карточек в колоде больше нет' })
    ).toBeFocused()
    expect(deleted).toEqual(['1', '2'])
  })
})
