import { afterEach, expect, it, vi } from 'vitest'
import { openContentStore, vaultCachePrefix } from './content-store'

// Run operations in the order in which their network responses arrive.
vi.mock('idb', () => ({
  async openDB() {
    const records = new Map<string, unknown>()
    return {
      close() {},
      async put() {},
      transaction() {
        return {
          done: Promise.resolve(),
          store: {
            get: async (key: string) => records.get(key),
            put: async (row: unknown, key: string) => records.set(key, row),
            delete: async (key: string) => records.delete(key),
            getAllKeys: async () =>
              [...records.keys()].filter((key) =>
                key.startsWith(vaultCachePrefix + '/')
              )
          }
        }
      }
    }
  }
}))

const key = vaultCachePrefix + '/api/vault'
const first = { rev: 1, blob: 'first' }
const second = { rev: 2, blob: 'second' }

afterEach(() => vi.unstubAllGlobals())

it('orders overlapping vault responses by revision and fences reads started during DELETE', async () => {
  const db = (await openContentStore('session', () => true))!
  await db.updateVault(key, first, 20)
  expect(await db.updateVault(key, second, 10)).toBe(true)
  expect(await db.updateVault(key, first, 30)).toBe(false)
  expect(await db.read([key])).toEqual([second])
  await db.updateVault(key, undefined, 15)
  expect(await db.updateVault(key, second, 40)).toBe(false)
  expect(await db.read([key])).toEqual([undefined])
})

it('prunes the old vault URL after migration and fences a delayed first read without disturbing kept or newer rows', async () => {
  vi.stubGlobal('IDBKeyRange', { bound: () => undefined })
  const db = (await openContentStore('session', () => true))!
  const kept = vaultCachePrefix + '/api/v1/cards/pin/kept'
  const created = vaultCachePrefix + '/api/v1/cards/device/new'
  await db.updateVault(key, first, 10)
  await db.updateVault(created, second, 30)
  await db.prune(new Set([kept]), 20, 'vault')
  expect(await db.updateVault(key, first, 10)).toBe(false)
  expect(await db.updateVault(key + '/pending', first, 15)).toBe(false)
  expect(await db.updateVault(kept, first, 10)).toBe(true)
  expect(await db.read([key, kept, created])).toEqual([
    undefined,
    first,
    second
  ])
})
