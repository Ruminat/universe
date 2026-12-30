import { expect, test } from './fixture.js'

test('Document search opens its folders and shows the full file name on a phone', async ({
  page
}) => {
  await page.goto('/__ui/documents')
  await page.getByRole('button', { name: /^Документы/ }).click()

  const personal = page.getByRole('button', { name: /^Личные документы/ })
  const bank = page.getByRole('button', { name: /^Банковские документы/ })
  const file = page.getByRole('link', {
    name: 'Проездной документ с длинным названием',
    exact: true
  })
  const search = page.getByRole('searchbox', { name: 'Поиск документов' })

  await expect(personal.locator('.fold-title')).toHaveCSS(
    'color',
    'rgb(184, 163, 185)'
  )
  await expect(bank.locator('.fold-title')).toHaveCSS(
    'color',
    'rgb(168, 179, 155)'
  )
  await expect(personal).toHaveAttribute('aria-expanded', 'false')

  await search.fill('13 ноя 2025')
  await expect(page.getByRole('status')).toHaveText('Найдено: 1')
  await expect(file).toBeVisible()
  await expect(bank).toBeHidden()
  await expect(file).toHaveCSS('white-space', 'normal')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390
  )

  await search.clear()
  await expect(personal).toHaveAttribute('aria-expanded', 'false')
  await expect(bank).toBeVisible()
})

test('A Markdown document card keeps its content and uses a themed section icon', async ({
  page
}) => {
  await page.goto('/__ui/documents?markdown')
  const documents = page.getByRole('button', { name: 'Документы', exact: true })
  await expect(documents.locator('.fold-icon path')).toHaveCount(1)
  await documents.click()
  const form = page.getByRole('link', { name: 'Заявление' })
  await expect(form.locator('svg')).toBeVisible()

  const instructions = page.getByRole('button', {
    name: 'Инструкции',
    exact: true
  })
  await expect(instructions.locator('.fold-title')).toHaveCSS(
    'color',
    'rgb(157, 184, 173)'
  )
  await expect(instructions.locator('.fold-icon path')).toHaveCount(1)
  await instructions.click()
  await expect(page.getByRole('link', { name: 'Руководство' })).toHaveAttribute(
    'href',
    'https://example.test/guide'
  )
})
