import { expect, test } from './fixture.js'

test('Billing opens without horizontal overflow on a phone', async ({
  page
}) => {
  await page.goto('/__ui/billing')

  const heading = page.getByRole('button', { name: /^Billing Address/ })
  const address = page.getByText('42 Example Avenue, Unit 105', { exact: true })
  await expect(heading).toHaveAttribute('aria-expanded', 'false')
  await expect(address).toBeHidden()
  await heading.click()
  await expect(heading).toHaveAttribute('aria-expanded', 'true')
  await expect(address).toBeVisible()
  await expect(address).toHaveCSS('color', 'rgb(207, 159, 134)')
  await page.evaluate(() => document.fonts.ready)
  await expect(address).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390
  )
})
