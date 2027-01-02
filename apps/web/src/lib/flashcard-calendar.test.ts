import { expect, it } from 'vitest'
import {
  monthDates,
  shiftDate,
  shiftMonth,
  weekdayIndex
} from './flashcard-calendar'

it('lists every date of a month, including a leap day', () => {
  expect(monthDates('2027-01')).toHaveLength(31)
  expect(monthDates('2028-02').at(-1)).toBe('2028-02-29')
})

it('moves across a year boundary', () => {
  expect(shiftMonth('2027-01', -1)).toBe('2026-12')
  expect(shiftMonth('2026-12', 1)).toBe('2027-01')
  expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01')
})

it('starts the week on Monday', () => {
  expect(weekdayIndex('2027-02-01')).toBe(0)
  expect(weekdayIndex('2027-01-31')).toBe(6)
})
