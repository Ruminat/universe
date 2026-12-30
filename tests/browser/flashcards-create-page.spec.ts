import { expect, test } from '@playwright/test'
import { summaryEndpoint } from './summary-fixture.js'

const origin = 'https://localhost:14321'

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

test('Empty user creates Flashcards page in one click and gets redirected', async ({
  page
}) => {
  let hasFlashcards = false
  let createCalls = 0
  let failOnce = true

  await page.route(summaryEndpoint, (route) =>
    route.fulfill({
      json: {
        version: hasFlashcards ? 'empty-space-v2' : 'empty-space-v1',
        kinds: {},
        capabilities: { phrasebook: false },
        navigation: { sections: [], pages: [] },
        hasFlashcards,
        hasPrivateCards: false
      }
    })
  )

  await page.route('**/api/v1/flashcards/page', (route) => {
    createCalls++
    if (failOnce) {
      failOnce = false
      return route.fulfill({
        status: 503,
        json: { error: 'Service Unavailable' }
      })
    }
    hasFlashcards = true
    return route.fulfill({
      status: 200,
      json: { created: true, hasFlashcards: true }
    })
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.locator('[data-onboarding-slot]')).toBeVisible()
  const createButton = page.getByRole('button', {
    name: 'Добавить Flashcards'
  })
  await expect(createButton).toBeVisible()

  // First click simulates a transient failure and shows a toast error.
  await createButton.click()
  await expect(
    page.getByText('Не удалось создать страницу Flashcards')
  ).toBeVisible()
  await expect(createButton).toBeEnabled()
  expect(createCalls).toBe(1)

  // Second click succeeds, updates navigation, and redirects to /flashcards/.
  await createButton.click()
  await expect(page).toHaveURL(/\/flashcards\/$/)
  await expect(page.locator('h1.brand')).toHaveText('Flashcards')
  await expect(page.getByRole('button', { name: 'Импорт из ИИ' })).toBeVisible()
  expect(createCalls).toBe(2)

  // Returning home hides the quick-add Flashcards button.
  await page.goto('/')
  await expect(page.locator('[data-onboarding-slot]')).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Добавить Flashcards' })
  ).toHaveCount(0)
})
