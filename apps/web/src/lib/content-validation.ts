import { isCardColor, type CardColor } from './card-appearance'
import { isPhrasebook } from './phrasebook'

export const contentKinds = [
  'document',
  'billing',
  'medicine',
  'trip',
  'event',
  'phrasebook',
  'catalog',
  'politics',
  'naming'
] as const

export type ContentKind = (typeof contentKinds)[number]

export type CatalogHeader = {
  title: string
  entries: { id: string; title: string; summary: string }[]
}

export type TripHeader = {
  title: string
  summary: string
  from: string
  to?: string | null
  color?: CardColor
  icon?: string
}

export type ContentCard = {
  id: string
  version: string
  cards: number
  header?: TripHeader | CatalogHeader
  lastEventDay?: string
  tripId?: string
}

export type SpaceSection = {
  id: string
  title: string
  sortOrder: number
  revision: number
  updatedAt?: number
}

export type SpacePageSummary = {
  id: string
  sectionId?: string
  title: string
  description?: string
  icon?: string
  sortOrder: number
  revision: number
  updatedAt?: number
}

export type SpaceNavigation = {
  sections: SpaceSection[]
  pages: SpacePageSummary[]
}

export type ContentSummary = {
  supportsPhrasebook?: boolean
  version?: string
  navigation?: SpaceNavigation
  hasFlashcards?: boolean
  hasPrivateCards?: boolean
} & Partial<
  Record<
    ContentKind,
    {
      count: number
      cardCount: number
      version: string
      invalid?: boolean
      lastUpdated: number
      items: ContentCard[]
    }
  >
>

export type ContentRecord<T> = { id: string; version?: string; body: T }
export type ContentPage<T> = { items: ContentRecord<T>[]; nextCursor?: string }

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function validateSummary(
  summary: ContentSummary | undefined
): ContentSummary {
  if (!summary || typeof summary !== 'object' || Array.isArray(summary))
    throw new Error('Invalid content summary')
  for (const kind of contentKinds) {
    const entry = summary[kind]
    if (entry === undefined) continue
    if (
      !entry ||
      !Array.isArray(entry.items) ||
      entry.items.length !== entry.count ||
      !Number.isSafeInteger(entry.cardCount) ||
      entry.cardCount < 0 ||
      (entry.invalid !== undefined && typeof entry.invalid !== 'boolean') ||
      typeof entry.version !== 'string' ||
      !Number.isSafeInteger(entry.lastUpdated) ||
      entry.items.some(
        (item) =>
          !item ||
          typeof item.id !== 'string' ||
          typeof item.version !== 'string' ||
          !Number.isSafeInteger(item.cards) ||
          item.cards < 0
      ) ||
      new Set(entry.items.map((item) => item.id)).size !== entry.count ||
      (kind === 'catalog' &&
        entry.items.reduce((total, item) => total + item.cards, 0) !==
          entry.cardCount)
    )
      throw new Error('Invalid content index')
  }
  return summary
}

export function parseSpaceNavigation(
  value: unknown
): SpaceNavigation | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return undefined
  const raw = value as { sections?: unknown; pages?: unknown }
  const sections: SpaceSection[] = []
  if (Array.isArray(raw.sections)) {
    for (const s of raw.sections) {
      if (
        !isObject(s) ||
        typeof s.id !== 'string' ||
        typeof s.title !== 'string' ||
        typeof s.sortOrder !== 'number' ||
        typeof s.revision !== 'number'
      ) {
        continue
      }
      const section: SpaceSection = {
        id: s.id,
        title: s.title,
        sortOrder: s.sortOrder,
        revision: s.revision
      }
      if (typeof s.updatedAt === 'number') section.updatedAt = s.updatedAt
      sections.push(section)
    }
  }
  const pages: SpacePageSummary[] = []
  if (Array.isArray(raw.pages)) {
    for (const p of raw.pages) {
      if (
        !isObject(p) ||
        typeof p.id !== 'string' ||
        typeof p.title !== 'string' ||
        typeof p.sortOrder !== 'number' ||
        typeof p.revision !== 'number'
      ) {
        continue
      }
      const page: SpacePageSummary = {
        id: p.id,
        title: p.title,
        sortOrder: p.sortOrder,
        revision: p.revision
      }
      if (typeof p.sectionId === 'string') page.sectionId = p.sectionId
      if (typeof p.description === 'string') page.description = p.description
      if (typeof p.icon === 'string') page.icon = p.icon
      if (typeof p.updatedAt === 'number') page.updatedAt = p.updatedAt
      pages.push(page)
    }
  }
  return { sections, pages }
}

function isValidTripIcon(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 80 &&
    /^[a-z0-9-]*$/.test(value)
  )
}

export function isTripHeader(value: unknown): value is TripHeader {
  return (
    isObject(value) &&
    typeof value.title === 'string' &&
    typeof value.summary === 'string' &&
    typeof value.from === 'string' &&
    (value.to == null || typeof value.to === 'string') &&
    (value.color == null || isCardColor(value.color)) &&
    (value.icon == null || isValidTripIcon(value.icon))
  )
}

const tripItemTextFields = [
  'date',
  'from',
  'to',
  'dep',
  'arr',
  'arrDate',
  'fromMap',
  'toMap',
  'carrier',
  'number',
  'name',
  'city',
  'time',
  'title',
  'note',
  'map'
] as const

function validTripItem(item: unknown) {
  if (!isObject(item) || typeof item.kind !== 'string') return false
  if (
    tripItemTextFields.some(
      (key) => item[key] != null && typeof item[key] !== 'string'
    )
  )
    return false
  if (
    item.documents != null &&
    (!Array.isArray(item.documents) ||
      !item.documents.every(
        (doc: unknown) =>
          isObject(doc) &&
          typeof doc.label === 'string' &&
          typeof doc.url === 'string'
      ))
  )
    return false
  return item.kind !== 'hotel' || typeof item.to === 'string'
}

export function validBody(
  kind: ContentKind,
  body: unknown,
  card?: ContentCard
) {
  if (!isObject(body)) return false
  if (kind === 'trip')
    return (
      typeof body.from === 'string' &&
      ['title', 'summary', 'to', 'drive'].every(
        (key) => body[key] == null || typeof body[key] === 'string'
      ) &&
      (body.color == null || isCardColor(body.color)) &&
      (body.icon == null || isValidTripIcon(body.icon))
    )
  if (kind === 'event')
    return (
      typeof body.tripId === 'string' &&
      (!card?.tripId || body.tripId === card.tripId) &&
      validTripItem(body.item)
    )
  if (kind === 'phrasebook') return isPhrasebook(body)
  return (
    kind !== 'catalog' ||
    ('entries' in body &&
      Array.isArray(body.entries) &&
      (!card || body.entries.length === card.cards))
  )
}

export function contentBody<T>(kind: ContentKind, id: string, body: T) {
  // Older imports may have an uppercase ID inside the JSON body.
  return kind === 'trip' || kind === 'catalog' ? { ...body, id } : body
}
