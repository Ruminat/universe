import { describe, expect, it } from 'vitest'
import {
  fmtDate,
  fmtDay,
  fmtNum,
  fmtPartialDate,
  fmtRangeShort
} from './format'

describe('форматирование дат', () => {
  it('различает полные и неполные даты', () => {
    expect(fmtDate('2025-05-17')).toBe('17 мая 2025')
    expect(fmtDay('2025-05-17')).toBe('17 мая')
    expect(fmtPartialDate('2025-05')).toBe('май 2025')
    expect(fmtPartialDate('2025')).toBe('2025')
    expect(fmtDate('')).toBe('')
    expect(fmtDate('не дата')).toBe('не дата')
  })

  it.each([
    ['2025-07-10', '2025-07-12', '10–12 июл'],
    ['2025-09-20', '2025-10-11', '20 сен – 11 окт'],
    ['2025-12-28', '2026-01-03', '28 дек 2025 – 3 янв 2026'],
    ['2025-07-10', '2025-07-10', '10 июл'],
    ['2025-11-22', null, 'с 22 ноя']
  ])('сокращает диапазон %s → %s', (from, to, expected) => {
    expect(fmtRangeShort(from, to)).toBe(expected)
  })

  it('использует запятую в дробных числах', () => {
    expect(fmtNum(2.5)).toBe('2,5')
    expect(fmtNum(12)).toBe('12')
  })
})
