import { expect, test } from '@playwright/test'
import { addSessionCookie } from './session-fixture.js'
import { summaryEndpoint } from './summary-fixture.js'

test('Travel groups trips by year, loads details lazily, and renders composite blocks', async ({
  context,
  page
}) => {
  await addSessionCookie(context)
  const travel = { id: 'travel', title: 'Travel', sortOrder: 2, revision: 1 }
  const trips = [
    {
      id: 'lake',
      title: 'Озёрный край',
      from: '2024-06-04',
      color: 'teal',
      icon: 'mountains'
    },
    { id: 'orchard', title: 'Сад', from: '2023-06-04' }
  ]
  const card = (id: string) => ({ id, cards: 1, version: '1' })
  let blocks: unknown[] | undefined
  let tripLookups = 0
  await page.route(summaryEndpoint, (route) =>
    route.fulfill({
      json: {
        version: String(travel.revision),
        kinds: {
          trip: {
            count: 2,
            cardCount: 2,
            version: '1',
            lastUpdated: 1,
            items: trips.map(({ id, ...trip }) => ({
              ...card(id),
              header: { ...trip, summary: '' }
            }))
          },
          event: {
            count: 1,
            cardCount: 1,
            version: '1',
            lastUpdated: 1,
            items: [{ ...card('trail'), tripId: 'lake' }]
          }
        },
        navigation: {
          sections: [],
          pages: [
            { id: 'home', title: 'Главная', sortOrder: 1, revision: 1 },
            travel
          ]
        }
      }
    })
  )
  await page.route('**/api/v1/pages/travel', (route) =>
    route.fulfill({
      json: {
        ...travel,
        content: '## Озёрный край\n\nЗаметки о жилье',
        ...(blocks ? { blocks } : {})
      }
    })
  )
  await page.route('**/api/v1/content/trip/lookup', (route) => {
    tripLookups++
    return route.fulfill({
      json: {
        items: trips.map(({ id, ...trip }) => ({ ...card(id), body: trip }))
      }
    })
  })
  await page.route('**/api/v1/content/event/lookup', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            ...card('trail'),
            body: {
              tripId: 'lake',
              item: { kind: 'event', date: '2024-06-04', name: 'Прогулка' }
            }
          }
        ]
      }
    })
  )

  await page.goto('/p/travel/')
  const year2024 = page.locator('section.year[aria-label="2024"]')
  const year2023 = page.locator('section.year[aria-label="2023"]')
  await expect(year2024).toBeVisible()
  await expect(year2023).toBeVisible()

  const lakeFold = page.locator('[data-fold="travel.lake"]')
  await expect(lakeFold).toBeVisible()
  await expect(lakeFold).toHaveAttribute('style', /--tok-teal/)

  // Collapse the default-expanded trip and verify #find opens it and loads events.
  await lakeFold.locator(':scope > .fold-head').click()
  await expect(lakeFold).toHaveAttribute('data-open', 'false')
  await page.evaluate(() => {
    location.hash = '#find=travel.lake/0'
  })
  await expect(page.getByText('Прогулка')).toBeVisible()
  await expect(lakeFold).toHaveAttribute('data-open', 'true')
  expect(tripLookups).toBeGreaterThanOrEqual(1)

  // Composite blocks render both the Travel widget and custom Markdown notes.
  travel.revision++
  blocks = [
    { id: 'trips', type: 'widget', widget: 'travel' },
    {
      id: 'checklist',
      type: 'markdown',
      title: 'Чеклист',
      open: true,
      markdown: 'Взять паспорт и страховку'
    }
  ]
  await page.reload()
  await expect(year2024).toBeVisible()
  await expect(page.getByText('Взять паспорт и страховку')).toBeVisible()
})
