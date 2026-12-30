import { expect, it, vi } from 'vitest'
import { privateFetch } from './private-api'
import { DeleteConflict, deletePrivateCard } from './vault-setup'

vi.mock(import('./private-api'), async (importOriginal) => ({
  ...(await importOriginal()),
  openContentCache: async () => undefined,
  privateFetch: vi.fn<typeof privateFetch>()
}))

it('при конфликте удаления не повторяет запрос с новой ревизией', async () => {
  vi.stubGlobal('window', globalThis)
  const { signal } = new AbortController()
  vi.mocked(privateFetch).mockResolvedValueOnce(
    Response.json({ rev: 8 }, { status: 409 })
  )
  await expect(
    deletePrivateCard('/api/v1/cards/pin/first', 7, signal)
  ).rejects.toBeInstanceOf(DeleteConflict)
  expect(privateFetch).toHaveBeenCalledExactlyOnceWith(
    '/api/v1/cards/pin/first',
    expect.objectContaining({
      method: 'DELETE',
      body: JSON.stringify({ rev: 7 }),
      signal
    })
  )
})
