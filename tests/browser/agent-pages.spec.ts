import { expect, test } from '@playwright/test'
import { summaryEndpoint } from './summary-fixture.js'

const origin = 'https://localhost:14321'
const apiOrigin = 'http://127.0.0.1:18090'

test.beforeEach(async ({ context }) => {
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
})

test('New empty space has no default pages on desktop or mobile', async ({
  page
}) => {
  const cardRequests: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/cards'))
      cardRequests.push(request.url())
  })
  await page.route(summaryEndpoint, (route) =>
    route.fulfill({
      json: {
        version: 'empty-space-v1',
        kinds: {},
        capabilities: { phrasebook: false },
        navigation: { sections: [], pages: [] },
        hasFlashcards: false,
        hasPrivateCards: false
      }
    })
  )

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await expect(page.locator('[data-onboarding-slot]')).toBeVisible()
  await expect(page.locator('[data-onboarding-slot]')).toContainText(
    'Что умеет Universe'
  )
  await expect(page.locator('.nav-pages').getByRole('link')).toHaveCount(0)
  expect(cardRequests).toEqual([])

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Открыть навигацию' }).click()
  const drawer = page.getByRole('dialog', { name: 'Навигация' })
  await expect(drawer.getByRole('link')).toHaveCount(0)
  await expect(drawer.getByText('Страниц пока нет')).toBeVisible()
})

test('Agent creates sections and arbitrary pages that persist and update in the UI', async ({
  page,
  request
}) => {
  const grantRes = await request.post(`${apiOrigin}/api/v1/agents`, {
    headers: {
      Authorization: 'Bearer universe-browser-fixture-session',
      'Idempotency-Key': `agent-pages-test-${Date.now()}`
    },
    data: {
      scopes: ['read:page', 'write:page'],
      lifetimeSeconds: 600
    }
  })
  expect(grantRes.status(), await grantRes.text()).toBe(201)
  const { token } = (await grantRes.json()) as { token: string }
  const auth = { Authorization: `Bearer ${token}` }

  const createdPageIds: string[] = []
  let createdSectionId = ''

  try {
    const secRes = await request.post(`${apiOrigin}/internal/v1/sections`, {
      headers: auth,
      data: { title: 'Кулинария' }
    })
    expect(secRes.ok()).toBe(true)
    const section = (await secRes.json()) as { id: string; title: string }
    createdSectionId = section.id
    expect(section.id).toBe('kulinariya')

    const pagesToCreate = [
      {
        sectionId: createdSectionId,
        title: 'Cooking',
        description: 'Любимые рецепты',
        content: '# Паста\n\n- Вода\n- Соль'
      },
      {
        sectionId: createdSectionId,
        title: 'Супы',
        content: 'Крем-суп из тыквы'
      },
      {
        title: 'General',
        content: 'Стартовая страница пространства'
      },
      {
        title: 'Medicine notes',
        content: 'Заметки о здоровье от агента'
      },
      {
        title: 'Мои заметки',
        content: 'Совершенно новая страница'
      }
    ]

    for (const item of pagesToCreate) {
      const res = await request.post(`${apiOrigin}/internal/v1/pages`, {
        headers: auth,
        data: item
      })
      expect(res.ok()).toBe(true)
      const created = (await res.json()) as { id: string }
      createdPageIds.push(created.id)
    }

    // First page lives on `/` (direct URL redirects to `/`, no duplicate link in nav).
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/p/cooking/')
    await expect(page).toHaveURL(/\/$/)
    await expect(page.locator('h1.brand')).toHaveText('Cooking')
    await expect(page.locator('[data-space-page="cooking"]')).toContainText(
      'Паста'
    )
    await expect(
      page.locator('.nav-pages').getByRole('link', { name: 'Cooking' })
    ).toHaveCount(0)
    await expect(
      page.locator('.nav-pages').getByRole('link', { name: 'Супы' })
    ).toBeVisible()
    await expect(
      page.locator('.nav-pages').getByRole('link', { name: 'Мои заметки' })
    ).toBeVisible()

    // Reload browser and verify persistence on home page.
    await page.reload()
    await expect(page.locator('h1.brand')).toHaveText('Cooking')
    await expect(page.locator('[data-space-page="cooking"]')).toContainText(
      'Вода'
    )

    // Navigate via SPA link to the custom Russian page.
    await page
      .locator('.nav-pages')
      .getByRole('link', { name: 'Мои заметки' })
      .click()
    await expect(page).toHaveURL(/\/p\/moi-zametki\/$/)
    await expect(page.locator('h1.brand')).toHaveText('Мои заметки')
    await expect(page.locator('[data-space-page="moi-zametki"]')).toContainText(
      'Совершенно новая страница'
    )

    // Open agent-created General and Medicine notes pages by direct URL.
    await page.goto('/p/general/')
    await expect(page.locator('[data-space-page="general"]')).toContainText(
      'Стартовая страница пространства'
    )
    const medicineId = createdPageIds[3]
    await page.goto(`/p/${medicineId}/`)
    await expect(
      page.locator(`[data-space-page="${medicineId}"]`)
    ).toContainText('Заметки о здоровье от агента')

    // Agent updates Cooking content; user sees the update after reload on `/`.
    const updateRes = await request.put(
      `${apiOrigin}/internal/v1/pages/cooking`,
      {
        headers: auth,
        data: {
          title: 'Cooking',
          content: '# Обновлённая паста\n\nДобавлен базилик'
        }
      }
    )
    expect(updateRes.ok()).toBe(true)

    await page.goto('/')
    await expect(page.locator('[data-space-page="cooking"]')).toContainText(
      'Добавлен базилик'
    )

    // Site search indexes both non-home pages and the home page (`/`).
    await page.getByRole('button', { name: 'Поиск', exact: true }).click()
    await page.getByRole('combobox').fill('тыквы')
    await page.getByRole('option').filter({ hasText: 'Супы' }).click()
    await expect(page).toHaveURL(/\/p\/supy\/$/)
    await expect(page.locator('[data-space-page="supy"]')).toContainText(
      'Крем-суп из тыквы'
    )

    await page.getByRole('button', { name: 'Поиск', exact: true }).click()
    await page.getByRole('combobox').fill('базилик')
    await page.getByRole('option').filter({ hasText: 'Cooking' }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.locator('[data-space-page="cooking"]')).toContainText(
      'Добавлен базилик'
    )

    // Live update when returning to tab and when a non-home page is deleted.
    await page.goto('/p/supy/')
    const secondUpdate = await request.put(
      `${apiOrigin}/internal/v1/pages/supy`,
      {
        headers: auth,
        data: {
          title: 'Супы',
          content: '# Супы v2\n\nСвежий пармезан'
        }
      }
    )
    expect(secondUpdate.ok()).toBe(true)
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange'))
    )
    await expect(page.locator('[data-space-page="supy"]')).toContainText(
      'Свежий пармезан'
    )

    // Mobile drawer includes the home page.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Открыть навигацию' }).click()
    const drawer = page.getByRole('dialog', { name: 'Навигация' })
    await expect(drawer.getByRole('link', { name: /Cooking/ })).toBeVisible()
    await expect(drawer.getByRole('link', { name: /Супы/ })).toBeVisible()
    await page.getByRole('button', { name: 'Закрыть навигацию' }).click()

    // Deleting the currently open page switches to the not-found view on refresh.
    const deleteSupy = await request.delete(
      `${apiOrigin}/internal/v1/pages/supy`,
      { headers: auth }
    )
    expect(deleteSupy.ok()).toBe(true)
    createdPageIds.splice(createdPageIds.indexOf('supy'), 1)
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange'))
    )
    await expect(page.locator('[data-space-not-found]')).toBeVisible()
  } finally {
    for (const id of createdPageIds) {
      await request.delete(`${apiOrigin}/internal/v1/pages/${id}`, {
        headers: auth
      })
    }
    if (createdSectionId) {
      await request.delete(
        `${apiOrigin}/internal/v1/sections/${createdSectionId}`,
        { headers: auth }
      )
    }
  }
})
