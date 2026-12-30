import { expect, test } from '@playwright/test'
import { addSessionCookie } from './session-fixture.js'
import { fetchFullSummary, summaryEndpoint } from './summary-fixture.js'

test('A documents card on the home page loads the archive and opens the file from a search link', async ({
  context,
  page
}) => {
  await addSessionCookie(context)
  const meta = { id: 'general', title: 'Общее', sortOrder: 1, revision: 1 }
  await page.route(summaryEndpoint, async (route) => {
    const source = await fetchFullSummary(route)
    await route.fulfill({
      json: {
        ...(await source.json()),
        navigation: { sections: [], pages: [meta] }
      }
    })
  })
  await page.route('**/api/v1/pages/general', (route) =>
    route.fulfill({ json: { ...meta, content: '## Документы' } })
  )
  await page.goto('/#find=files.Примеры/0')
  const document = page.getByRole('link', {
    name: 'Образец удостоверения',
    exact: true
  })
  await expect(document).toBeInViewport()
  await expect(document).toHaveAttribute(
    'href',
    'https://example.invalid/document'
  )
  await expect(
    page.getByRole('link', { name: 'Электронная подпись' })
  ).toHaveAttribute('href', 'https://example.invalid/signature')
  await expect(page.getByRole('button', { name: /^Документы/ })).toHaveCount(1)
})
