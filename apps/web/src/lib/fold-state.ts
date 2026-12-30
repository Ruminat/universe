import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

// Общее состояние «что свёрнуто» (сервер /api/state, синхронизация — скрипт в Base.astro).
// Для частей страницы, которые рисует не Astro (группы в «Секретах»): прочитать, изменить, подписаться.
export type FoldState = Record<string, boolean>

export const CACHE_KEY = 'folds'
export const PENDING_KEY = 'folds-pending'
export const CHANGED_EVENT = 'folds:changed'

export function catalogFoldKey(group: string, entry: string) {
  return `catalog:${foldDigest(JSON.stringify([group, entry]))}`
}

const bytes = new TextEncoder()

function foldDigest(id: string) {
  return bytesToHex(sha256(bytes.encode(id)))
}

export function tripFoldKey(id: string) {
  const legacyKey = `travel.${id}`
  return validFoldKey(legacyKey) ? legacyKey : `travel:${foldDigest(id)}`
}

function validFoldKey(key: string) {
  return bytes.encode(key).length <= 200 && /^[\p{L}\p{Nd}._: -]+$/u.test(key)
}

export function validFoldChanges(state: FoldState): FoldState {
  return Object.fromEntries(
    Object.entries(state).flatMap(([key, value]) => {
      if (typeof value !== 'boolean') return []
      if (validFoldKey(key)) return [[key, value]]
      if (key.startsWith('travel.')) {
        const normalized = tripFoldKey(key.slice(7))
        if (!Object.hasOwn(state, normalized)) return [[normalized, value]]
      }
      return []
    })
  )
}

declare global {
  interface Window {
    foldState?: {
      loadLocal(): Promise<void>
      initialLayout(): Promise<void>
      get(): FoldState
      record(changes: FoldState): void
    }
  }
}

export function readStored(key: string): FoldState {
  try {
    const result = JSON.parse(localStorage.getItem(key) || '{}')
    return result && typeof result === 'object' && !Array.isArray(result)
      ? result
      : {}
  } catch {
    return {}
  }
}

// Скрипт Base.astro может запуститься позже React-острова: тогда берём то же, что он применит сам
export function getFoldState(): FoldState {
  return window.foldState?.get() ?? {}
}

export function recordFoldState(changes: FoldState) {
  if (window.foldState) window.foldState.record(changes)
  else
    window.addEventListener('load', () => window.foldState?.record(changes), {
      once: true
    })
}

// Пришло новое состояние с сервера или из другой вкладки
export function onFoldState(fn: (state: FoldState) => void) {
  const h = (e: Event) => fn((e as CustomEvent<FoldState>).detail)
  document.addEventListener(CHANGED_EVENT, h)
  return () => document.removeEventListener(CHANGED_EVENT, h)
}
