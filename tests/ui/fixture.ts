import { expect, test as base } from '@playwright/test'

export const test = base.extend<{ blockApiRequests: void }>({
  blockApiRequests: [
    async ({ context }, use) => {
      const requests: string[] = []
      await context.route(
        ({ pathname }) =>
          pathname === '/api' ||
          pathname.startsWith('/api/') ||
          pathname === '/login.js',
        async (route) => {
          requests.push(route.request().url())
          await route.abort()
        }
      )
      await use()
      expect(requests, 'The UI stand must not request the API').toEqual([])
    },
    { auto: true }
  ]
})

export { expect }
