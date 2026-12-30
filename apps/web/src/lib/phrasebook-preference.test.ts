import { expect, test, vi, afterEach } from 'vitest'
import {
  languageSelection,
  type LanguageSelection
} from './phrasebook-preference'
import { PrivateAPIError, requestPrivate } from './private-api'

vi.mock(import('./private-api'), async (load) => ({
  ...(await load()),
  requestPrivate: vi.fn<typeof requestPrivate>()
}))
afterEach(() => vi.resetAllMocks())

test('keeps the last tap while a stale PATCH is reconciled', async () => {
  let saved = { languageId: 'tr', revision: 1 }
  const first = Promise.withResolvers<Response>()
  const rebased = Promise.withResolvers<Response>()
  const patches: { languageId: string; revision: number }[] = []
  let reads = 0
  vi.mocked(requestPrivate).mockImplementation(async (_path, init) => {
    if (init?.method === 'PATCH') {
      const command = JSON.parse(typeof init.body === 'string' ? init.body : '')
      patches.push(command)
      if (patches.length === 1) return first.promise
      saved = { languageId: command.languageId, revision: saved.revision + 1 }
      return Response.json({ revision: saved.revision })
    }
    if (++reads === 2) return rebased.promise
    return Response.json(saved)
  })
  const life = new AbortController()
  let state: LanguageSelection | undefined
  const select = languageSelection(
    life.signal,
    (s) => {
      state = s
    },
    async () => {}
  )
  select.refresh()
  await vi.waitFor(() => expect(state?.ready).toBe(true))
  select.choose('ko')
  select.choose('ae')
  first.reject(new PrivateAPIError(409))
  await vi.waitFor(() => expect(reads).toBe(2))
  select.choose('zh')
  saved = { languageId: 'ae', revision: 2 }
  rebased.resolve(Response.json(saved))
  await vi.waitFor(() =>
    expect(state).toEqual({ id: 'zh', ready: true, error: '' })
  )
  expect(patches).toEqual([
    { languageId: 'ko', revision: 1 },
    { languageId: 'zh', revision: 2 }
  ])
  life.abort()
})

test('keeps an acknowledged language when readback fails', async () => {
  let failRead = false
  const patch = vi.fn<() => void>()
  vi.mocked(requestPrivate).mockImplementation(async (_path, init) => {
    if (init?.method === 'PATCH') {
      patch()
      failRead = true
      return Response.json({ revision: 2 })
    }
    if (failRead) throw TypeError('offline')
    return Response.json({ languageId: 'ko', revision: 1 })
  })
  const publish = vi.fn<(s: LanguageSelection) => void>()
  const life = new AbortController()
  const select = languageSelection(life.signal, publish, async () => {})
  select.refresh()
  await vi.waitFor(() =>
    expect(publish).toHaveBeenLastCalledWith({
      id: 'ko',
      ready: true,
      error: ''
    })
  )
  select.choose('tr')
  await vi.waitFor(() =>
    expect(publish).toHaveBeenLastCalledWith({
      id: 'tr',
      ready: true,
      error: 'Язык сохранён. Не удалось проверить изменения с других устройств.'
    })
  )
  expect(patch).toHaveBeenCalledTimes(1)
  life.abort()
})
