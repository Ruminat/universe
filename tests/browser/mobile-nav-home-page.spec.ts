import { expect, test } from '@playwright/test'
import { addSessionCookie } from './session-fixture.js'
import { summaryEndpoint } from './summary-fixture.js'

test('Home-only space links to home in mobile navigation without an empty state', async ({
  context,
  page
}) => {
  await addSessionCookie(context)
  await page.route(summaryEndpoint, (route) =>
    route.fulfill({
      json: {
        version: 'mobile-home-only-v1',
        kinds: {},
        capabilities: { phrasebook: false },
        navigation: {
          sections: [],
          pages: [
            {
              id: 'home',
              title: 'Домашняя',
              description: 'Ежедневные заметки',
              sortOrder: 0,
              revision: 1
            }
          ]
        },
        hasFlashcards: false,
        hasPrivateCards: false
      }
    })
  )
  await page.route('**/api/v1/pages/home', (route) =>
    route.fulfill({
      json: {
        id: 'home',
        title: 'Домашняя',
        description: 'Ежедневные заметки',
        content: 'Текст',
        sortOrder: 0,
        revision: 1,
        updatedAt: 0
      }
    })
  )

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await expect(page.locator('h1.brand')).toHaveText('Домашняя')
  await expect(page.locator('.nav-logo')).toHaveAttribute(
    'aria-current',
    'page'
  )
  await expect(page.locator('.nav-pages').getByRole('link')).toHaveCount(0)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Открыть навигацию' }).click()
  const drawer = page.getByRole('dialog', { name: 'Навигация' })
  const homeLink = drawer.getByRole('link', { name: /Домашняя/ })
  await expect(homeLink).toBeVisible()
  await expect(drawer.locator('a').first()).toHaveAttribute('href', '/')
  await expect(homeLink).toHaveAttribute('href', '/')
  await expect(homeLink).toHaveAttribute('aria-current', 'page')
  await expect(homeLink).toContainText('Ежедневные заметки')
  await expect(drawer.getByText('Страниц пока нет')).toHaveCount(0)
})

test('Home link is active and closes the drawer when selected from another page', async ({
  context,
  page
}) => {
  await addSessionCookie(context)
  await page.route(summaryEndpoint, (route) =>
    route.fulfill({
      json: {
        version: 'mobile-home-link-v1',
        kinds: {},
        capabilities: { phrasebook: false },
        navigation: {
          sections: [],
          pages: [
            {
              id: 'home',
              title: 'Домашняя',
              description: 'Ежедневные заметки',
              sortOrder: 0,
              revision: 1
            },
            {
              id: 'notes',
              title: 'Заметки',
              description: 'Другие записи',
              sortOrder: 1,
              revision: 1
            }
          ]
        },
        hasFlashcards: false,
        hasPrivateCards: false
      }
    })
  )
  for (const [id, title] of [
    ['home', 'Домашняя'],
    ['notes', 'Заметки']
  ]) {
    await page.route(`**/api/v1/pages/${id}`, (route) =>
      route.fulfill({
        json: {
          id,
          title,
          description: '',
          content: 'Текст',
          sortOrder: id === 'home' ? 0 : 1,
          revision: 1,
          updatedAt: 0
        }
      })
    )
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/p/notes/')
  await page.getByRole('button', { name: 'Открыть навигацию' }).click()
  const drawer = page.getByRole('dialog', { name: 'Навигация' })
  const homeLink = drawer.getByRole('link', { name: /Домашняя/ })
  await expect(homeLink).toBeVisible()
  await expect(homeLink).toHaveAttribute('href', '/')
  await expect(drawer.locator('a').first()).toHaveAttribute('href', '/')
  await expect(homeLink).not.toHaveAttribute('aria-current', 'page')
  await expect(drawer.getByRole('link', { name: /Заметки/ })).toHaveAttribute(
    'aria-current',
    'page'
  )
  await homeLink.click()
  await expect(page).toHaveURL('/')
  await expect(drawer).not.toBeVisible()
})

test('Flashcards-only space links back to the Universe overview in the mobile drawer', async ({
  context,
  page
}) => {
  await addSessionCookie(context)
  await page.route(summaryEndpoint, (route) =>
    route.fulfill({
      json: {
        version: 'mobile-flashcards-only-v1',
        kinds: {},
        capabilities: { phrasebook: false },
        navigation: { sections: [], pages: [] },
        hasFlashcards: true,
        hasPrivateCards: false
      }
    })
  )

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/flashcards/')
  const drawer = page.getByRole('dialog', { name: 'Навигация' })
  const homeLink = drawer.getByRole('link', { name: 'Universe', exact: true })
  await page.getByRole('button', { name: 'Открыть навигацию' }).click()
  await expect(drawer.locator('a').first()).toHaveAttribute('href', '/')
  await expect(
    drawer.getByRole('link', { name: /Flashcards/ })
  ).toHaveAttribute('aria-current', 'page')
  await homeLink.click()
  await expect(page).toHaveURL('/')
  await expect(drawer).not.toBeVisible()
  await expect(page.locator('[data-onboarding-slot]')).toBeVisible()

  await page.getByRole('button', { name: 'Открыть навигацию' }).click()
  await expect(homeLink).toHaveAttribute('aria-current', 'page')
})
