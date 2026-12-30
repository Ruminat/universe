import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let activeUserId: string | undefined = 'user-1'

vi.mock('./private-api', () => ({
  accountStorageKey: (key: string) =>
    activeUserId ? `${key}.${activeUserId}` : undefined
}))

import {
  clearCardAppearanceCache,
  isCardColor,
  readCardAppearance,
  setCardAppearance
} from './card-appearance'

function createMemoryStorage(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      return store.get(key) ?? null
    },
    key(index: number) {
      return [...store.keys()][index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
    setItem(key: string, value: string) {
      store.set(key, value)
    }
  }
}

describe('card-appearance', () => {
  const originalStorage = globalThis.localStorage
  const originalDocument = globalThis.document

  beforeEach(() => {
    activeUserId = 'user-1'
    clearCardAppearanceCache()
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true
    })
    Object.defineProperty(globalThis, 'document', {
      value: { dispatchEvent: () => true },
      configurable: true
    })
  })

  afterEach(() => {
    activeUserId = undefined
    clearCardAppearanceCache()
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalStorage,
      configurable: true
    })
    Object.defineProperty(globalThis, 'document', {
      value: originalDocument,
      configurable: true
    })
  })

  it('stores and sanitizes title, icon, and color per card', () => {
    setCardAppearance('travel.docs', {
      title: '  Мои документы  ',
      icon: 'airplane',
      d: 'M0 0 L10 10',
      color: 'teal'
    })
    expect(readCardAppearance('travel.docs')).toEqual({
      title: 'Мои документы',
      icon: 'airplane',
      d: 'M0 0 L10 10',
      color: 'teal'
    })

    setCardAppearance('travel.docs', { title: 'Только название' })
    expect(readCardAppearance('travel.docs')).toEqual({
      title: 'Только название'
    })

    setCardAppearance('travel.docs', {})
    expect(readCardAppearance('travel.docs')).toBeUndefined()
  })

  it('rejects control characters in title and unknown colors', () => {
    setCardAppearance('bad', {
      title: 'line1\nline2',
      color: 'neon' as never
    })
    expect(readCardAppearance('bad')).toBeUndefined()
    expect(isCardColor('teal')).toBe(true)
    expect(isCardColor('neon')).toBe(false)
  })
})
