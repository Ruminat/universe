import { type BrowserContext, test } from '@playwright/test'

export const origin = 'https://localhost:14321'
export const fixtureSession = 'universe-browser-fixture-session'
export const otherSession = 'universe-browser-other-session'

export function setSessionCookie(
  context: BrowserContext,
  value = fixtureSession
) {
  return context.addCookies([
    {
      name: '__Host-universe',
      value,
      url: origin,
      secure: true,
      httpOnly: true,
      sameSite: 'Strict'
    }
  ])
}

export function useFixtureSession() {
  test.beforeEach(async ({ context }) => {
    await setSessionCookie(context)
  })
}
