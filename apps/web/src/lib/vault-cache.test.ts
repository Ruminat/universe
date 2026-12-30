import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  openContentCache,
  privateSession,
  PrivateAPIError,
  requestPrivate
} from './private-api'
import { vaultCachePrefix, type ContentStore } from './content-store'
import { readVault, vaultCache } from './vault-cache'
import { deviceSession, newDeviceKey, seal } from './vault'

vi.mock(import('./private-api'), async (original) => ({
  ...(await original()),
  openContentCache: vi.fn<typeof openContentCache>(),
  privateSession: vi.fn<typeof privateSession>(),
  requestPrivate: vi.fn<typeof requestPrivate>()
}))

const endpoint = '/api/v1/cards/pin/first'
const key = vaultCachePrefix + endpoint
const signal = new AbortController().signal
const blob = await seal(await deviceSession(newDeviceKey()), { items: [] })
const saved = { rev: 3, blob }
const read = vi.fn<ContentStore['read']>()
const update = vi.fn<ContentStore['updateVault']>()

beforeEach(() => {
  vi.stubGlobal('window', globalThis)
  vi.mocked(privateSession).mockResolvedValue({
    authenticated: true,
    userId: 'one'
  })
  vi.mocked(openContentCache).mockResolvedValue({
    read,
    updateVault: update,
    close() {},
    put: async () => {},
    remove: async () => {},
    prune: async () => {}
  })
  read.mockResolvedValue([saved])
  update.mockImplementation(async (_, value) => {
    read.mockResolvedValue([value])
    return true
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('checks the revision and uses the encrypted copy on an exact match', async () => {
  vi.mocked(requestPrivate).mockResolvedValue(
    Response.json({ rev: 3, unchanged: true })
  )
  await expect(readVault(endpoint, signal)).resolves.toEqual(saved)
  expect(requestPrivate).toHaveBeenCalledExactlyOnceWith(
    '/api/v1/cards/pin/first?since=3',
    {
      signal
    }
  )
  expect(update).not.toHaveBeenCalled()
})

it('rechecks the cache after an offline unlock and discards a remote deletion', async () => {
  vi.mocked(requestPrivate)
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(Response.json({ rev: 0, blob: '' }))
    .mockRejectedValueOnce(new TypeError())
  await expect(readVault(endpoint, signal, true)).resolves.toEqual(saved)
  await expect(readVault(endpoint, signal, true)).resolves.toEqual({
    rev: 0,
    blob: ''
  })
  expect(requestPrivate).toHaveBeenNthCalledWith(2, endpoint + '?since=3', {
    signal
  })
  await expect(readVault(endpoint, signal, true)).rejects.toBeInstanceOf(
    TypeError
  )
})

it('ignores malformed storage and keeps only the encrypted wire fields', async () => {
  read.mockResolvedValue([{ rev: 3, blob: 'plain' }])
  vi.mocked(requestPrivate).mockResolvedValue(
    Response.json({ ...saved, pin: 'ignored' })
  )
  await expect(readVault(endpoint, signal)).resolves.toEqual(saved)
  expect(requestPrivate).toHaveBeenCalledWith(endpoint, { signal })
  expect(update).toHaveBeenCalledWith(key, saved, expect.any(Number))
})

it('invalidates a missing vault and never reuses an unconfirmed revision', async () => {
  vi.mocked(requestPrivate).mockResolvedValueOnce(
    Response.json({ rev: 0, blob: '' })
  )
  await expect(readVault(endpoint, signal)).resolves.toEqual({
    rev: 0,
    blob: ''
  })
  expect(update).toHaveBeenCalledWith(key, undefined, expect.any(Number))
  vi.mocked(requestPrivate).mockResolvedValue(
    Response.json({ rev: 4, unchanged: true })
  )
  await expect(readVault(endpoint, signal)).rejects.toThrow(
    'Не удалось прочитать сейф'
  )
})

it('uses offline fallback only for a network failure within the same session', async () => {
  const denied = new PrivateAPIError(403)
  vi.mocked(requestPrivate)
    .mockRejectedValueOnce(denied)
    .mockRejectedValueOnce(new TypeError())
  await expect(readVault(endpoint, signal, true)).rejects.toBe(denied)
  await expect(readVault(endpoint, signal, true)).rejects.toBeInstanceOf(
    TypeError
  )
  expect(requestPrivate).toHaveBeenLastCalledWith(endpoint, { signal })
  vi.mocked(requestPrivate)
    .mockResolvedValueOnce(Response.json(saved))
    .mockRejectedValueOnce(new TypeError())
  await expect(readVault(endpoint, signal, true)).resolves.toEqual(saved)
  await expect(readVault(endpoint, signal, true)).resolves.toEqual(saved)
  vi.mocked(requestPrivate).mockImplementation(async () => {
    vi.mocked(privateSession).mockResolvedValue({
      authenticated: true,
      userId: 'two'
    })
    throw new TypeError()
  })
  await expect(readVault(endpoint, signal, true)).rejects.toThrow(
    'Сессия изменилась'
  )
})

it('does not reveal a response if the session changed during storage', async () => {
  vi.mocked(requestPrivate).mockResolvedValue(Response.json(saved))
  update.mockImplementation(async () => {
    vi.mocked(privateSession).mockResolvedValue({
      authenticated: true,
      userId: 'two'
    })
    return true
  })
  await expect(readVault(endpoint, signal, true)).rejects.toThrow(
    'Сессия изменилась'
  )
})

it('does not block a successful read or write when IndexedDB fails', async () => {
  read.mockRejectedValue(new Error('storage'))
  update.mockRejectedValue(new Error('quota'))
  vi.mocked(requestPrivate).mockResolvedValue(Response.json(saved))
  await expect(readVault(endpoint, signal)).resolves.toEqual(saved)
  await expect(vaultCache(endpoint).update(saved)).resolves.toBeUndefined()
})

it('rechecks the current copy after a network failure or delayed confirmation', async () => {
  const latest = { ...saved, rev: 4 }
  read.mockResolvedValueOnce([saved]).mockResolvedValueOnce([latest])
  vi.mocked(requestPrivate).mockRejectedValueOnce(new TypeError())
  await expect(readVault(endpoint, signal, true)).resolves.toEqual(latest)
  read.mockResolvedValueOnce([saved]).mockResolvedValueOnce([undefined])
  vi.mocked(requestPrivate).mockResolvedValueOnce(
    Response.json({ rev: 3, unchanged: true })
  )
  await expect(readVault(endpoint, signal, true)).rejects.toThrow(
    'Сейф изменился'
  )
})

it('does not serve a stale copy after a failed write or failed denial invalidation', async () => {
  update.mockRejectedValue(new Error('quota'))
  vi.mocked(requestPrivate).mockRejectedValue(new TypeError())
  await vaultCache(endpoint).update({ ...saved, rev: 4 })
  await expect(readVault(endpoint, signal, true)).rejects.toBeInstanceOf(
    TypeError
  )
  expect(requestPrivate).toHaveBeenLastCalledWith(endpoint, { signal })
  const other = '/api/v1/cards/device/other'
  vi.mocked(requestPrivate).mockRejectedValueOnce(new PrivateAPIError(403))
  await expect(readVault(other, signal, true)).rejects.toBeInstanceOf(
    PrivateAPIError
  )
  await expect(readVault(other, signal, true)).rejects.toBeInstanceOf(TypeError)
})

it('discards a full response rejected by the storage revision check', async () => {
  update.mockResolvedValue(false)
  vi.mocked(requestPrivate).mockResolvedValueOnce(
    Response.json({ ...saved, rev: 2 })
  )
  await expect(readVault(endpoint, signal)).resolves.toEqual(saved)
})
