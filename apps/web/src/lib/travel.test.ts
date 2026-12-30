import { describe, expect, it } from 'vitest'
import { lastDay, nights, tripEndDate, type Trip } from './travel'

describe('tripEndDate', () => {
  it('uses explicit end date when present', () => {
    expect(
      tripEndDate({ from: '2042-01-10', to: '2042-01-15' }, '2042-01-20')
    ).toBe('2042-01-15')
  })

  it('uses lastEventDay when to is missing and lastEventDay is after from', () => {
    expect(tripEndDate({ from: '2042-01-10', to: null }, '2042-01-18')).toBe(
      '2042-01-18'
    )
  })

  it('keeps from when lastEventDay is earlier than the trip start', () => {
    expect(tripEndDate({ from: '2042-01-10', to: null }, '2041-12-30')).toBe(
      '2042-01-10'
    )
  })
})

describe('lastDay', () => {
  const base: Trip = {
    id: 'trip-1',
    title: 'Поездка',
    from: '2042-05-01',
    to: null,
    summary: '',
    items: []
  }

  it('returns explicit trip.to when set', () => {
    expect(
      lastDay({
        ...base,
        to: '2042-05-04',
        items: [
          {
            kind: 'event',
            date: '2042-05-10',
            name: 'Событие'
          }
        ]
      })
    ).toBe('2042-05-04')
  })

  it('picks the latest date across legs, arrDate and hotel checkout', () => {
    expect(
      lastDay({
        ...base,
        items: [
          {
            kind: 'flight',
            date: '2042-05-01',
            arrDate: '2042-05-02',
            from: 'A',
            to: 'B'
          },
          {
            kind: 'hotel',
            date: '2042-05-02',
            to: '2042-05-09',
            name: 'Отель'
          },
          {
            kind: 'event',
            date: '2042-04-28',
            name: 'Раннее событие'
          }
        ]
      })
    ).toBe('2042-05-09')
  })

  it('falls back to trip.from when all items precede it', () => {
    expect(
      lastDay({
        ...base,
        items: [{ kind: 'event', date: '2042-04-20', name: 'Подготовка' }]
      })
    ).toBe('2042-05-01')
  })
})

describe('nights', () => {
  it('counts nights between ISO dates', () => {
    expect(nights('2042-05-01', '2042-05-06')).toBe(5)
  })
})
