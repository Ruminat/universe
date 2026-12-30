import { expect, test } from 'vitest'
import { cardLayoutDay, isCardLayout, matchesCardLayout } from './card-layout'

const region = {
  getBoundingClientRect: () => ({ width: 390 })
} as HTMLElement

const snapshot = {
  version: 3,
  width: 390,
  height: 100,
  folds: [],
  cards: [
    { id: 'travel.example', open: true, x: 0, y: 0, width: 390, height: 100 }
  ]
}

test('date-dependent Travel layouts expire when the local calendar day changes', () => {
  const today = cardLayoutDay()
  expect(matchesCardLayout({ ...snapshot, travelDay: today }, region, {})).toBe(
    true
  )
  expect(
    matchesCardLayout({ ...snapshot, travelDay: '2000-1-1' }, region, {})
  ).toBe(false)
  expect(matchesCardLayout(snapshot, region, {})).toBe(true)
})

test('malformed persisted geometry is rejected', () => {
  expect(isCardLayout(snapshot)).toBe(true)
  expect(isCardLayout({ ...snapshot, travelDay: 0 })).toBe(false)
  expect(
    isCardLayout({
      ...snapshot,
      cards: [{ ...snapshot.cards[0], height: Infinity }]
    })
  ).toBe(false)
})
