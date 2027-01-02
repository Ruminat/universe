import { expect, test, type Page } from '@playwright/test'
import { deferred } from './deferred.js'
import {
  addSessionCookie,
  deck,
  desktopDevice,
  first,
  review,
  second,
  start
} from './flashcards-fixture.js'

const hinted = {
  ...first,
  hint: 'Отдельная подсказка'
}

async function pressPhysical(
  page: Page,
  init: {
    code: string
    key: string
    ctrlKey?: boolean
    metaKey?: boolean
    repeat?: boolean
  }
) {
  await page.evaluate((eventInit) => {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        ...eventInit
      })
    )
  }, init)
}

async function mockUndoableQueue(
  page: Page,
  queue: { current: (typeof hinted)[] }
) {
  await page.route('**/api/v1/flashcards/study?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const items = queue.current
    const only = query.get('only')
    const selected = only
      ? items.filter((item) => String(item.id) === only)
      : query.has('deck')
        ? items
        : []
    const summary = {
      total: 1,
      due: items.length,
      newCount: items.filter((item) => item.revision === 0).length,
      nextDueAt: items.length ? undefined : '2027-01-01T10:00:00Z'
    }
    return route.fulfill({
      json: {
        ...summary,
        now: '2026-12-12T10:00:00Z',
        items: selected,
        decks: [{ deck, ...summary }]
      }
    })
  })
  await page.route(review, async (route) => {
    const body = route.request().postDataJSON() as {
      rating: string
      revision: number
    }
    const id = Number(new URL(route.request().url()).pathname.split('/').at(-2))
    if (body.rating === 'undo') {
      const restored = queue.current.find((item) => item.id === id) ?? hinted
      queue.current = [
        { ...restored, revision: body.revision + 1 },
        ...queue.current.filter((item) => item.id !== id)
      ]
    } else {
      queue.current = queue.current.filter((item) => item.id !== id)
    }
    await route.fulfill({ json: { revision: body.revision + 1 } })
  })
}

test.beforeEach(async ({ context }) => {
  await addSessionCookie(context)
})

test.describe('desktop shortcuts', () => {
  test.use(desktopDevice)

  test('H shows the hint and Ctrl+Z undoes a rating, including Russian layout', async ({
    page
  }, testInfo) => {
    const queue = { current: [hinted] }
    await mockUndoableQueue(page, queue)
    await start(page)
    await expect(
      page.getByRole('heading', { name: hinted.front })
    ).toBeVisible()
    await expect(page.getByText(hinted.hint)).toBeHidden()
    await expect(page.locator('.flashcard-hint-area kbd')).toBeVisible()
    await expect(page.locator('.flashcard-hint-area kbd')).toHaveText('H')
    await pressPhysical(page, { code: 'KeyH', key: 'р' })
    await expect(page.getByText(hinted.hint)).toBeVisible()
    await page.keyboard.press('Space')
    await expect(page.getByText(hinted.back, { exact: true })).toBeVisible()
    await expect(page.getByText(hinted.hint)).toBeHidden()
    await page.keyboard.press('ArrowRight')
    await expect(
      page.getByRole('heading', { name: 'Занятие завершено' })
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Отменить оценку' })
    ).toBeVisible()
    await expect(page.locator('.study-undo kbd')).toBeVisible()
    await pressPhysical(page, { code: 'KeyZ', key: 'я', ctrlKey: true })
    await expect(
      page.getByRole('heading', { name: hinted.front })
    ).toBeVisible()
    await expect(page.getByRole('button', { name: /^Помню/ })).toBeEnabled()
    await page.keyboard.press('ArrowRight')
    await expect(
      page.getByRole('heading', { name: 'Занятие завершено' })
    ).toBeVisible()
    await page.keyboard.press('Control+Z')
    await expect(
      page.getByRole('heading', { name: hinted.front })
    ).toBeVisible()
    await page.screenshot({
      path: testInfo.outputPath('undo-desktop.png')
    })
  })

  test('Cmd+Z undoes during study and ignored keys stay inactive', async ({
    page
  }) => {
    const secondHinted = { ...second, hint: 'Вторая подсказка' }
    const queue = { current: [hinted, secondHinted] }
    await mockUndoableQueue(page, queue)
    await start(page)
    await expect(
      page.getByRole('heading', { name: hinted.front })
    ).toBeVisible()
    await page.keyboard.press('ArrowRight')
    await expect(
      page.getByRole('heading', { name: secondHinted.front })
    ).toBeVisible()
    await pressPhysical(page, {
      code: 'KeyZ',
      key: 'z',
      ctrlKey: true,
      repeat: true
    })
    await expect(
      page.getByRole('heading', { name: secondHinted.front })
    ).toBeVisible()
    await page.keyboard.press('Meta+Z')
    await expect(
      page.getByRole('heading', { name: hinted.front })
    ).toBeVisible()
    await expect(page.getByRole('button', { name: /^Помню/ })).toBeEnabled()
    await page.keyboard.press('ArrowRight')
    await expect(
      page.getByRole('heading', { name: secondHinted.front })
    ).toBeVisible()
    await page.keyboard.press('Control+K')
    await expect(page.locator('[data-search]')).toBeVisible()
    await page.keyboard.press('Control+Z')
    await page.keyboard.press('Escape')
    await expect(
      page.getByRole('heading', { name: secondHinted.front })
    ).toBeVisible()
    await page.evaluate(() => {
      const input = document.createElement('input')
      input.setAttribute('aria-label', 'Черновик')
      document.querySelector('.flashcards')?.append(input)
      input.focus()
    })
    const draft = page.getByLabel('Черновик')
    await draft.pressSequentially('абв')
    await expect(draft).toHaveValue('абв')
    await page.keyboard.press('Control+Z')
    await expect(draft).not.toHaveValue('абв')
    await expect(
      page.getByRole('heading', { name: secondHinted.front })
    ).toBeVisible()
  })
})

test.describe('continue session', () => {
  test.use(desktopDevice)

  test('Continue starts the next queue only after click and waits for pending reviews', async ({
    page
  }) => {
    let items = [{ ...first, revision: 1, new: false }]
    let due = 1
    const held = deferred()
    await page.route('**/api/v1/flashcards/study?*', (route) => {
      const query = new URL(route.request().url()).searchParams
      const summary = {
        total: 1,
        due,
        newCount: 0,
        nextDueAt: due ? undefined : '2027-01-01T10:00:00Z'
      }
      return route.fulfill({
        json: {
          ...summary,
          now: '2026-12-12T10:00:00Z',
          items: query.has('deck') ? items : [],
          decks: [{ deck, ...summary }]
        }
      })
    })
    await page.route(review, async (route) => {
      await held.promise
      items = []
      due = 1
      await route.fulfill({
        json: { revision: route.request().postDataJSON().revision + 1 }
      })
    })
    await start(page)
    await expect(
      page.getByRole('button', { name: 'Показать ответ' })
    ).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(
      page.getByRole('heading', { name: 'Занятие завершено' })
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Продолжить занятие' })
    ).toHaveCount(0)
    await expect(page.getByText('1 из 1')).toBeVisible()
    held.resolve()
    await expect(
      page.getByRole('button', { name: 'Продолжить занятие' })
    ).toBeVisible()
    await page.getByText('Подробности занятия').click()
    await expect(
      page.getByText('Есть карточки для следующего занятия')
    ).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'Занятие завершено' })
    ).toBeVisible()
    items = [{ ...first, revision: 2, new: false, front: 'Следующий вопрос' }]
    due = 1
    await page.getByRole('button', { name: 'Продолжить занятие' }).click()
    await expect(
      page.getByRole('heading', { name: 'Следующий вопрос' })
    ).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'Занятие завершено' })
    ).toBeHidden()
  })
})

test('Shortcut hints stay hidden and the finish actions fit a phone screen', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  let items = [{ ...hinted, revision: 1, new: false }]
  await page.route('**/api/v1/flashcards/study?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const summary = {
      total: 1,
      due: 1,
      newCount: 0
    }
    return route.fulfill({
      json: {
        ...summary,
        now: '2026-12-12T10:00:00Z',
        items: query.has('deck') ? items : [],
        decks: [{ deck, ...summary }]
      }
    })
  })
  await page.route(review, (route) => {
    items = []
    return route.fulfill({ json: { revision: 2 } })
  })
  await start(page)
  await expect(page.getByRole('button', { name: 'Подсказка' })).toBeVisible()
  await expect(page.locator('.flashcard-hint-area kbd')).toBeHidden()
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(390)
  await page.getByRole('button', { name: /^Помню/ }).tap()
  await expect(
    page.getByRole('button', { name: 'Продолжить занятие' })
  ).toBeVisible()
  await expect(page.locator('.study-undo kbd')).toBeHidden()
  await expect(
    page.getByRole('button', { name: 'Продолжить занятие' })
  ).toBeInViewport({ ratio: 1 })
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(390)
})
