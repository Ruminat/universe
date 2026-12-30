import { accountStorageKey } from './private-api'

export type CardColor =
  | 'blue'
  | 'teal'
  | 'yellow'
  | 'orange'
  | 'purple'
  | 'green'
  | 'lightblue'
  | 'red'
  | 'plain'

export interface CardAppearance {
  title?: string
  icon?: string
  d?: string
  color?: CardColor
}

export const CARD_COLORS: readonly {
  readonly id: CardColor
  readonly label: string
  readonly token: string
}[] = [
  { id: 'blue', label: 'Синий', token: '--tok-blue' },
  { id: 'teal', label: 'Бирюзовый', token: '--tok-teal' },
  { id: 'green', label: 'Зелёный', token: '--tok-green' },
  { id: 'yellow', label: 'Жёлтый', token: '--tok-yellow' },
  { id: 'orange', label: 'Глиняный', token: '--tok-orange' },
  { id: 'red', label: 'Красный', token: '--tok-red' },
  { id: 'purple', label: 'Фиолетовый', token: '--tok-purple' },
  { id: 'lightblue', label: 'Голубой', token: '--tok-lightblue' },
  { id: 'plain', label: 'Нейтральный', token: '--bright' }
]

const validColors = new Set<string>(CARD_COLORS.map((c) => c.id))
const safePathPattern = /^[\dA-Za-z.,\s+-]+$/
const STORAGE_KEY = 'universe:card-appearance'
export const CARD_APPEARANCE_CHANGED = 'universe:card-appearance-changed'

export function cardAppearanceStorageKey(): string | undefined {
  return accountStorageKey(STORAGE_KEY)
}

export function isCardColor(value: unknown): value is CardColor {
  return typeof value === 'string' && validColors.has(value)
}

export function cardColorToken(color: CardColor): string {
  return color === 'plain' ? '--bright' : `--tok-${color}`
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function sanitizeEntry(raw: unknown): CardAppearance | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const result: CardAppearance = {}
  if (typeof record.title === 'string') {
    const trimmed = record.title.trim()
    if (
      trimmed.length > 0 &&
      trimmed.length <= 120 &&
      !hasControlChar(trimmed)
    ) {
      result.title = trimmed
    }
  }
  if (
    typeof record.icon === 'string' &&
    record.icon.length > 0 &&
    record.icon.length <= 80 &&
    typeof record.d === 'string' &&
    record.d.length > 0 &&
    record.d.length <= 4096 &&
    safePathPattern.test(record.d)
  ) {
    result.icon = record.icon
    result.d = record.d
  }
  if (isCardColor(record.color)) {
    result.color = record.color
  }
  return result.title || result.icon || result.color ? result : undefined
}

function readAll(
  storageKey: string | undefined
): Record<string, CardAppearance> {
  if (!storageKey) return {}
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return {}
    const clean: Record<string, CardAppearance> = {}
    for (const [key, value] of Object.entries(parsed)) {
      const entry = sanitizeEntry(value)
      if (entry) clean[key] = entry
    }
    return clean
  } catch {
    return {}
  }
}

export function setCardAppearance(
  id: string,
  next: CardAppearance | undefined
): void {
  const storageKey = cardAppearanceStorageKey()
  if (!storageKey) return
  const all = readAll(storageKey)
  const clean = next ? sanitizeEntry(next) : undefined
  if (clean) all[id] = clean
  else delete all[id]
  try {
    if (Object.keys(all).length === 0) localStorage.removeItem(storageKey)
    else localStorage.setItem(storageKey, JSON.stringify(all))
  } catch {
    // Ignore storage quota errors in private browsing.
  }
  document.dispatchEvent(
    new CustomEvent(CARD_APPEARANCE_CHANGED, { detail: { id, value: clean } })
  )
}

let cachedKey: string | undefined
let cachedRaw: string | null = null
let cachedMap: Record<string, CardAppearance> = {}

export function clearCardAppearanceCache(): void {
  cachedKey = undefined
  cachedRaw = null
  cachedMap = {}
}

export function readCardAppearance(id: string): CardAppearance | undefined {
  if (typeof localStorage === 'undefined') return undefined
  const storageKey = cardAppearanceStorageKey()
  if (!storageKey) return undefined
  let raw: string | null = null
  try {
    raw = localStorage.getItem(storageKey)
  } catch {
    return cachedKey === storageKey ? cachedMap[id] : undefined
  }
  if (storageKey !== cachedKey || raw !== cachedRaw) {
    cachedKey = storageKey
    cachedRaw = raw
    cachedMap = readAll(storageKey)
  }
  return cachedMap[id]
}
