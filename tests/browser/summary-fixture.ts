import type { Route } from '@playwright/test'

export const summaryEndpoint = /\/api\/v1\/content-summary(?:\?.*)?$/

export function fetchFullSummary(route: Route) {
  const url = new URL(route.request().url())
  url.searchParams.delete('since')
  return route.fetch({ url: url.href })
}
