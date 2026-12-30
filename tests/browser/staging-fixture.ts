import type { BrowserContext } from '@playwright/test'

export const stagingOrigin = 'https://localhost:14321'

export function addStagingSessionCookie(
  context: BrowserContext,
  value: string
) {
  return context.addCookies([
    {
      name: '__Host-universe',
      value,
      url: stagingOrigin,
      secure: true,
      httpOnly: true,
      sameSite: 'Strict'
    }
  ])
}
