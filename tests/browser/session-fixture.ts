import type { BrowserContext } from '@playwright/test'

export async function addSessionCookie(context: BrowserContext) {
  await context.addCookies([
    {
      name: '__Host-universe',
      value: 'universe-browser-fixture-session',
      url: 'https://localhost:14321',
      secure: true,
      httpOnly: true,
      sameSite: 'Strict'
    }
  ])
}
