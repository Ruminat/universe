import { expect, test, type Page } from '@playwright/test'
import { setSessionCookie } from './login-fixture.js'
import { fetchFullSummary, summaryEndpoint } from './summary-fixture.js'

const home = {
  id: 'home',
  title: 'Главная',
  description: 'Домашняя страница',
  sortOrder: 0,
  revision: 1,
  updatedAt: 1
}

const guide = {
  id: 'guide',
  title: 'Справочник',
  description: 'Коротко о справочнике',
  sortOrder: 1,
  revision: 1,
  updatedAt: 1
}

const guideContent = [
  'Вводный абзац про уникальный маяк.',
  '## Начало',
  'Текст начала.',
  '## Список',
  '### Детали',
  '- Пункт альфа',
  '- Пункт бета',
  '## Конец',
  'Хвост страницы.'
].join('\n')

async function openSearch(page: Page, query: string) {
  const dialog = page.locator('dialog[data-search]')
  if (!(await dialog.isVisible()))
    await page.getByRole('button', { name: 'Поиск', exact: true }).click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('combobox').fill(query)
  await expect(dialog.getByRole('option').first()).toBeVisible()
  return dialog
}

async function closeSearch(page: Page) {
  const dialog = page.locator('dialog[data-search]')
  const close = dialog.getByRole('button', { name: 'Закрыть поиск' })
  if (await close.isVisible()) await close.click()
  else await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
}

test.beforeEach(async ({ page, context }) => {
  await setSessionCookie(context, 'universe-browser-fixture-session')
  await page.route(summaryEndpoint, (route) =>
    route.fulfill({
      json: {
        version: 'space-search-1',
        kinds: {},
        navigation: { sections: [], pages: [home, guide] }
      }
    })
  )
  await page.route('**/api/state', (route) =>
    route.fulfill({
      json:
        route.request().method() === 'PATCH'
          ? route.request().postDataJSON()
          : {}
    })
  )
  await page.route('**/api/v1/pages/home', (route) =>
    route.fulfill({
      json: {
        ...home,
        content: 'Домашний вводный текст.'
      }
    })
  )
  await page.route('**/api/v1/pages/guide', (route) =>
    route.fulfill({
      json: {
        ...guide,
        content: guideContent
      }
    })
  )
})

test('Search finds Space page cards, subsections and list items', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await expect(page.locator('[data-space-page="home"]')).toBeVisible()

  const intro = await openSearch(page, 'уникальный маяк')
  await expect(
    intro.getByRole('option').filter({ hasText: 'Справочник' })
  ).toBeVisible()
  await closeSearch(page)

  const title = await openSearch(page, 'коротко о справочнике')
  await expect(
    title.getByRole('option').filter({ hasText: 'Справочник' })
  ).toBeVisible()
  await closeSearch(page)

  const card = await openSearch(page, 'Список')
  const cardHit = card.getByRole('option').filter({ hasText: 'Список' })
  await expect(cardHit).toBeVisible()
  await expect(cardHit.locator('a')).toHaveAttribute('href', /#find=/)
  await closeSearch(page)

  const nested = await openSearch(page, 'Детали')
  await expect(
    nested.getByRole('option').filter({ hasText: 'Детали' }).locator('a')
  ).toHaveAttribute('href', /#find=/)
  await closeSearch(page)

  const item = await openSearch(page, 'пункт бета')
  await expect(
    item.getByRole('option').filter({ hasText: 'Пункт бета' }).locator('a')
  ).toHaveAttribute('href', /#find=.+\/\d+/)
})

test('Search jump from another page opens the nested card and highlights the item', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await expect(page.locator('[data-space-page="home"]')).toBeVisible()

  const dialog = await openSearch(page, 'пункт бета')
  await dialog.getByRole('option').filter({ hasText: 'Пункт бета' }).click()
  await expect(page).toHaveURL(/\/p\/guide\/#find=/)
  await expect(dialog).toBeHidden()
  const item = page.locator('[data-space-page] li', { hasText: 'Пункт бета' })
  await expect(item).toBeVisible()
  await expect(item).toBeInViewport()
  await expect(page.locator('[data-fold="page:guide:список"]')).toHaveAttribute(
    'data-open',
    'true'
  )
  await expect(
    page.locator('[data-fold="page:guide:список:детали"]')
  ).toHaveAttribute('data-open', 'true')
  await expect(item).toHaveClass(/search-hit/)
})

test('Search jump on the same Space page reopens a collapsed card', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/p/guide/')
  await expect(page.locator('[data-space-page="guide"]')).toBeVisible()

  const dialog = await openSearch(page, 'пункт альфа')
  await dialog.getByRole('option').filter({ hasText: 'Пункт альфа' }).click()
  await expect(dialog).toBeHidden()
  const item = page.locator('[data-space-page] li', { hasText: 'Пункт альфа' })
  await expect(item).toBeVisible()
  await expect(item).toBeInViewport()

  await page.getByRole('button', { name: 'Детали', exact: true }).click()
  await page.getByRole('button', { name: 'Список', exact: true }).click()
  await expect(item).toBeHidden()

  const again = await openSearch(page, 'пункт альфа')
  await again.getByRole('option').filter({ hasText: 'Пункт альфа' }).click()
  await expect(again).toBeHidden()
  await expect(item).toBeVisible()
  await expect(item).toBeInViewport()
})

test('Search finds a loaded documents widget item', async ({ page }) => {
  await page.route(summaryEndpoint, async (route) => {
    const source = await fetchFullSummary(route)
    await route.fulfill({
      json: {
        ...(await source.json()),
        navigation: { sections: [], pages: [home, guide] }
      }
    })
  })
  await page.route('**/api/v1/pages/guide', (route) =>
    route.fulfill({
      json: {
        ...guide,
        content: '',
        blocks: [
          {
            id: 'guide-docs',
            type: 'widget',
            widget: 'documents',
            title: 'Документы'
          }
        ]
      }
    })
  )
  await page.goto('/p/guide/')
  await page.getByRole('button', { name: /^Документы/ }).click()
  await page.getByRole('button', { name: /^Примеры/ }).click()
  await expect(
    page.getByRole('link', { name: 'Образец удостоверения', exact: true })
  ).toBeVisible()

  const dialog = await openSearch(page, 'Образец удостоверения')
  const hit = dialog
    .getByRole('option')
    .filter({ hasText: 'Образец удостоверения' })
  await expect(hit).toBeVisible()
  await expect(hit.locator('a')).toHaveAttribute('href', /#find=/)
  await hit.click()
  await expect(
    page.getByRole('link', { name: 'Образец удостоверения', exact: true })
  ).toBeInViewport()
})

test('Search skips a documents loading placeholder and finds the item later', async ({
  page
}) => {
  await page.route(summaryEndpoint, async (route) => {
    const source = await fetchFullSummary(route)
    await route.fulfill({
      json: {
        ...(await source.json()),
        navigation: { sections: [], pages: [home, guide] }
      }
    })
  })
  await page.route('**/api/v1/pages/guide', (route) =>
    route.fulfill({
      json: {
        ...guide,
        content: '',
        blocks: [
          {
            id: 'guide-docs',
            type: 'widget',
            widget: 'documents',
            title: 'Документы'
          }
        ]
      }
    })
  )
  let release: (() => void) | undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/v1/content/document**', async (route) => {
    await held
    await route.continue()
  })
  await page.goto('/p/guide/')
  await expect(page.getByText('Загружаем документы…')).toBeVisible()

  const loading = page.locator('dialog[data-search]')
  await page.getByRole('button', { name: 'Поиск', exact: true }).click()
  await expect(loading).toBeVisible()
  await loading.getByRole('combobox').fill('Документы')
  await expect(
    loading.getByRole('option').filter({ hasText: 'Документы' })
  ).toBeVisible()
  await loading.getByRole('combobox').fill('Загружаем документы')
  await expect(loading.getByRole('option')).toHaveCount(0)
  await expect(loading.locator('[data-search-results]')).not.toContainText(
    'Загружаем'
  )
  await closeSearch(page)

  release?.()
  await page.getByRole('button', { name: /^Документы/ }).click()
  await page.getByRole('button', { name: /^Примеры/ }).click()
  await expect(
    page.getByRole('link', { name: 'Образец удостоверения', exact: true })
  ).toBeVisible()

  const dialog = await openSearch(page, 'Образец удостоверения')
  await expect(
    dialog.getByRole('option').filter({ hasText: 'Образец удостоверения' })
  ).toBeVisible()
})

test('Search jump opens the second phrasebook widget', async ({ page }) => {
  await page.route(summaryEndpoint, (route) =>
    route.fulfill({
      json: {
        version: 'space-search-phrasebook',
        kinds: {
          phrasebook: {
            count: 1,
            cardCount: 1,
            version: 'v1',
            lastUpdated: 1,
            items: [{ id: 'phrasebook', version: 'v1', cards: 1 }]
          }
        },
        capabilities: { phrasebook: true },
        navigation: { sections: [], pages: [home, guide] }
      }
    })
  )
  await page.route('**/api/v1/pages/guide', (route) =>
    route.fulfill({
      json: {
        ...guide,
        content: '',
        blocks: [
          {
            id: 'phrases-home',
            type: 'widget',
            widget: 'phrasebook',
            title: 'Фразы дома'
          },
          {
            id: 'phrases-trip',
            type: 'widget',
            widget: 'phrasebook',
            title: 'Фразы в пути'
          }
        ]
      }
    })
  )
  await page.goto('/p/guide/')
  await expect(page.locator('[data-fold="phrases-trip"]')).toBeVisible()
  await expect(page.locator('[data-fold="phrases-home"]')).toHaveAttribute(
    'data-fold',
    'phrases-home'
  )

  const dialog = await openSearch(page, 'Фразы в пути')
  await dialog.getByRole('option').filter({ hasText: 'Фразы в пути' }).click()
  await expect(page.locator('[data-fold="phrases-trip"]')).toHaveAttribute(
    'data-open',
    'true'
  )
  await expect(
    page.locator('[data-fold="phrases-trip"] > .fold-head')
  ).toHaveClass(/search-hit/)
  await expect(page.locator('[data-fold="phrases-home"]')).toHaveAttribute(
    'data-open',
    'false'
  )
})

test('Search jump works when the Space page is the home page', async ({
  page
}) => {
  await page.route(summaryEndpoint, (route) =>
    route.fulfill({
      json: {
        version: 'space-search-home',
        kinds: {},
        navigation: { sections: [], pages: [guide] }
      }
    })
  )
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.locator('[data-space-page="guide"]')).toBeVisible()

  const dialog = await openSearch(page, 'пункт бета')
  await expect(
    dialog.getByRole('option').filter({ hasText: 'Пункт бета' }).locator('a')
  ).toHaveAttribute('href', /^\/#find=/)
  await dialog.getByRole('option').filter({ hasText: 'Пункт бета' }).click()
  await expect(page).toHaveURL(/\/#find=/)
  await expect(dialog).toBeHidden()
  const item = page.locator('[data-space-page] li', { hasText: 'Пункт бета' })
  await expect(item).toBeVisible()
  await expect(item).toBeInViewport()
})
