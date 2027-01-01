import { expect, type APIRequestContext } from '@playwright/test'

const pagesEndpoint = 'http://127.0.0.1:18090/api/v1/pages'
const headers = { Authorization: 'Bearer universe-browser-fixture-session' }

// Страницы живут в общей тестовой базе: первая из них подменяет главную в следующих тестах.
export function spacePageFixture() {
  const ids = new Set<string>()
  return {
    track(id: string) {
      ids.add(id)
    },
    async put(
      request: APIRequestContext,
      id: string,
      title: string,
      content: string,
      blocks?: unknown
    ) {
      ids.add(id)
      const response = await request.put(`${pagesEndpoint}/${id}`, {
        headers,
        data: blocks ? { title, content, blocks } : { title, content }
      })
      expect(response.ok(), await response.text()).toBeTruthy()
    },
    async cleanup(request: APIRequestContext) {
      for (const id of ids) {
        const response = await request.delete(`${pagesEndpoint}/${id}`, {
          headers
        })
        expect([200, 204, 404]).toContain(response.status())
      }
      ids.clear()
    }
  }
}
