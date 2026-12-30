import { describe, expect, it } from 'vitest'
import { isTripHeader, validBody } from '../../lib/content-validation'
import { tripAppearance } from './trip-appearance'

describe('tripAppearance', () => {
  it('uses explicit color and icon when provided', () => {
    const result = tripAppearance(
      {
        id: 't1',
        title: 'Стамбул',
        summary: 'Перелёт',
        from: '2026-05-01',
        color: 'purple',
        icon: 'compass'
      },
      0
    )
    expect(result.color).toBe('purple')
    expect(result.icon).toBe('compass')
    expect(result.iconPath).toBeTruthy()
  })

  it('assigns distinct colors to adjacent trips in the same year', () => {
    const colors = [0, 1, 2, 3, 4, 5, 6].map(
      (index) =>
        tripAppearance(
          {
            id: `trip-${index}`,
            title: `Поездка ${index}`,
            summary: '',
            from: '2026-06-01'
          },
          index
        ).color
    )
    expect(new Set(colors).size).toBe(7)
    expect(colors).not.toContain('red')
    expect(colors).not.toContain('plain')
  })

  it('picks icons by keywords in title or summary', () => {
    expect(
      tripAppearance({
        id: 'a',
        title: 'Бали',
        summary: 'Отдых на море',
        from: '2026-07-01'
      }).icon
    ).toBe('island')

    expect(
      tripAppearance({
        id: 'b',
        title: 'Кавказ',
        summary: 'Поход в горы',
        from: '2026-08-01'
      }).icon
    ).toBe('mountains')

    expect(
      tripAppearance({
        id: 'c',
        title: 'Ласточка в Выборг',
        summary: 'Поезд',
        from: '2026-09-01'
      }).icon
    ).toBe('train')

    expect(
      tripAppearance({
        id: 'd',
        title: 'Токио',
        summary: 'Весна в Японии',
        from: '2026-04-01'
      }).icon
    ).toBe('airplane')
  })

  it('validates trip color and icon in headers and bodies', () => {
    expect(
      isTripHeader({
        title: 'Токио',
        summary: 'Весна',
        from: '2026-04-01',
        color: 'teal',
        icon: 'airplane'
      })
    ).toBe(true)

    expect(
      isTripHeader({
        title: 'Токио',
        summary: 'Весна',
        from: '2026-04-01',
        color: 'neon'
      })
    ).toBe(false)

    expect(
      validBody('trip', {
        title: 'Токио',
        summary: 'Весна',
        from: '2026-04-01',
        color: 'blue',
        icon: 'map-pin'
      })
    ).toBe(true)

    expect(
      validBody('trip', {
        title: 'Токио',
        summary: 'Весна',
        from: '2026-04-01',
        icon: 'bad icon!'
      })
    ).toBe(false)
  })
})
