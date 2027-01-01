import { afterEach, describe, expect, it } from 'vitest'
import { tripFoldKey } from '../lib/fold-state'
import {
  ackPendingQueue,
  pendingValues,
  putPending,
  readPendingQueue,
  takePendingBatch
} from './fold-pending'

const store = new Map<string, string>()

afterEach(() => {
  store.clear()
})

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
    removeItem: (key: string) => {
      store.delete(key)
    }
  }
})

describe('очередь свёрнутости', () => {
  it('подтверждает только отправленную версию записи', () => {
    const first = putPending({}, { card: false })
    const newer = putPending(first, { card: true })
    expect(pendingValues(ackPendingQueue(newer, first))).toEqual({ card: true })
    expect(ackPendingQueue(newer, newer)).toEqual({})
  })

  it('берёт пачку из общей очереди', () => {
    const queue = putPending({}, { a: true, b: false, c: true })
    expect(Object.keys(takePendingBatch(queue, 2))).toEqual(['a', 'b'])
  })

  it('переносит старую запись поездки на нормализованный ключ', () => {
    store.set(
      'folds-pending',
      JSON.stringify({
        card: false,
        'travel.trip/old': true
      })
    )
    expect(pendingValues(readPendingQueue('folds-pending'))).toEqual({
      card: false,
      [tripFoldKey('trip/old')]: true
    })
  })
})
