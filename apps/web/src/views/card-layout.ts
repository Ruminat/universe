import type { FoldState } from '../lib/fold-state'

const formatVersion = 3
const cardSelector = '.fold-l1[data-fold], .content-empty'

type MeasuredCard = {
  id: string
  open: boolean
  x: number
  y: number
  width: number
  height: number
}

type Fold = { id: string; legacy: string; initial: boolean; open: boolean }
export type CardLayout = {
  version: number
  travelDay?: string | undefined
  width: number
  height: number
  folds: Fold[]
  cards: MeasuredCard[]
}

function dimension(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export function isCardLayout(value: unknown): value is CardLayout {
  if (!value || typeof value !== 'object') return false
  const layout = value as Partial<CardLayout>
  return (
    layout.version === formatVersion &&
    (layout.travelDay === undefined || typeof layout.travelDay === 'string') &&
    dimension(layout.width) &&
    dimension(layout.height) &&
    Array.isArray(layout.folds) &&
    layout.folds.every(
      (fold) =>
        fold &&
        typeof fold.id === 'string' &&
        typeof fold.legacy === 'string' &&
        typeof fold.initial === 'boolean' &&
        typeof fold.open === 'boolean'
    ) &&
    Array.isArray(layout.cards) &&
    layout.cards.length > 0 &&
    layout.cards.every(
      (card) =>
        card &&
        typeof card.id === 'string' &&
        typeof card.open === 'boolean' &&
        [card.x, card.y, card.width, card.height].every(dimension)
    )
  )
}

export function cardLayoutDay(today = new Date()) {
  return [today.getFullYear(), today.getMonth() + 1, today.getDate()].join('-')
}

export function matchesCardLayout(
  layout: CardLayout,
  region: HTMLElement,
  state: FoldState
) {
  return (
    (layout.travelDay === undefined || layout.travelDay === cardLayoutDay()) &&
    layout.width === region.getBoundingClientRect().width &&
    layout.folds.every(
      ({ id, legacy, initial, open }) =>
        (state[id] ?? state[legacy] ?? initial) === open
    )
  )
}

function awaitingCardBody(card: HTMLElement) {
  return !!card.querySelector('[data-trip-details-pending], .phrase-skeleton')
}

export function measureCardLayout(
  region: HTMLElement,
  scope = region
): CardLayout | undefined {
  const bounds = region.getBoundingClientRect()
  if (!bounds.width || !bounds.height) return
  const cards: MeasuredCard[] = []
  for (const card of scope.querySelectorAll<HTMLElement>(cardSelector)) {
    const { left, top, width, height } = card.getBoundingClientRect()
    if (!width || !height) continue
    const open = card.dataset.open === 'true'
    // Save only states that can be restored on the next visit.
    if (
      open &&
      (awaitingCardBody(card) ||
        card.querySelector(
          '[data-transient-layout], .phrase-row[open], .phrase-selection-status, [role="alert"]'
        ))
    )
      return
    cards.push({
      id: card.dataset.fold ?? 'empty',
      open,
      x: left - bounds.left,
      y: top - bounds.top,
      width,
      height
    })
  }
  if (!cards.length) return
  const folds = Array.from(
    scope.querySelectorAll<HTMLElement>('[data-fold]'),
    ({ dataset }) => ({
      id: dataset.fold!,
      legacy: dataset.foldLegacy ?? '',
      initial: dataset.foldDefault === 'true',
      open: dataset.open === 'true'
    })
  )
  return {
    version: formatVersion,
    travelDay: region.querySelector<HTMLElement>('[data-travel-layout-day]')
      ?.dataset.travelLayoutDay,
    width: bounds.width,
    height:
      scope === region
        ? bounds.height
        : Math.max(...cards.map(({ y, height }) => y + height)),
    cards,
    folds
  }
}

export function reserveLoadingCards(region: HTMLElement, layout: CardLayout) {
  const heights = new Map(
    layout.cards
      .filter((card) => card.open)
      .map((card) => [card.id, card.height])
  )
  for (const card of region.querySelectorAll<HTMLElement>(
    '[data-fold][data-open="true"]'
  )) {
    const height = heights.get(card.dataset.fold!)
    if (height && awaitingCardBody(card)) {
      card.dataset.reservedHeight = ''
      card.style.setProperty('--saved-card-height', height + 'px')
    }
  }
}

export function releaseSettledCards(
  region: HTMLElement,
  layout: CardLayout | undefined
) {
  for (const card of region.querySelectorAll<HTMLElement>(
    '[data-reserved-height]'
  )) {
    if (
      card.dataset.open === 'true' &&
      layout &&
      awaitingCardBody(card) &&
      !card.querySelector('[data-trip-details-pending] button')
    )
      continue
    delete card.dataset.reservedHeight
    card.style.removeProperty('--saved-card-height')
  }
}
