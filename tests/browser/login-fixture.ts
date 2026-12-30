import type { BrowserContext } from '@playwright/test'

export const origin = 'https://localhost:14321'

export function setSessionCookie(context: BrowserContext, value: string) {
  return context.addCookies([
    {
      name: '__Host-universe',
      value,
      url: origin,
      secure: true,
      httpOnly: true
    }
  ])
}
