import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fingerprint, newDeviceKey } from './vault'
import {
  deviceKey,
  isDeviceKey,
  migrateLegacyDeviceKey,
  setDeviceKey
} from './vault-device'

vi.mock('./private-api', () => ({
  accountStorageKey: (key: string) => `${key}.user`,
  mayMigrateLegacyStorage: () => true
}))

const scope = 'universe:vault-device.user'
const legacy = 'universe:vault-device'

function memory() {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
    removeItem: (key: string) => {
      store.delete(key)
    }
  })
  return store
}

beforeEach(() => {
  memory()
  vi.stubGlobal('navigator', {
    locks: {
      request: (_name: string, callback: () => unknown) =>
        Promise.resolve(callback())
    }
  })
})

const keyA = 'A'.repeat(43)
const keyB = 'B'.repeat(43)

describe('ключ устройства', () => {
  it('не затирает первый ключ вторым', async () => {
    const names: string[] = []
    vi.stubGlobal('navigator', {
      locks: {
        request: (name: string, callback: () => unknown) => {
          names.push(name)
          return Promise.resolve(callback())
        }
      }
    })
    await setDeviceKey(keyA, 'fpA')
    await setDeviceKey(keyB, 'fpB')
    expect(names).toEqual([scope, scope])
    expect(deviceKey()).toBe(keyA)
    expect(deviceKey('fpA')).toBe(keyA)
    expect(deviceKey('fpB')).toBe(keyB)
    expect(isDeviceKey(keyA)).toBe(true)
  })

  it('повтор того же ключа остаётся в основном слоте', async () => {
    await setDeviceKey(keyA, 'fpA')
    await setDeviceKey(keyA, 'fpOther')
    expect(deviceKey()).toBe(keyA)
    expect(localStorage.getItem(scope + '.fpOther')).toBeNull()
  })

  it('не пишет ключ, если слот не прочитать, и чтение само не падает', async () => {
    const store = memory()
    store.set(scope, keyA)
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('should not write')
      },
      removeItem: () => {
        throw new Error('should not remove')
      }
    })
    expect(deviceKey()).toBeNull()
    expect(deviceKey('fpA')).toBeNull()
    await expect(setDeviceKey(keyB, 'fpB')).rejects.toThrow(/ключ устройства/)
    expect(store.get(scope)).toBe(keyA)
    await expect(migrateLegacyDeviceKey('abcdefgh')).resolves.toBeUndefined()
  })

  it('переносит старый ключ аккаунта и молчит, если хранилище закрыто', async () => {
    const key = newDeviceKey()
    const dk = await fingerprint(key)
    localStorage.setItem(legacy, key)
    await migrateLegacyDeviceKey(dk)
    expect(localStorage.getItem(scope)).toBe(key)
    expect(localStorage.getItem(legacy)).toBeNull()
    expect(deviceKey(dk)).toBe(key)

    localStorage.setItem(legacy, keyB)
    await migrateLegacyDeviceKey(dk)
    expect(localStorage.getItem(legacy)).toBe(keyB)

    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {
        throw new Error('blocked')
      }
    })
    await expect(migrateLegacyDeviceKey(dk)).resolves.toBeUndefined()
  })
})
