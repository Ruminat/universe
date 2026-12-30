import { expect, it } from 'vitest'
import { parseSpaceMarkdown } from './space-page-markdown'
import { groupSpaceTrips, matchTravelHeading } from './space-travel'

const trips = [
  { id: 'remote', title: 'Тестовая поездка', from: '2025-01-10' },
  { id: 'north', title: 'Поездка на север', from: '2026-04-10' },
  { id: 'next', title: 'Следующая', from: '2027-05-10' },
  {
    id: 'current',
    title: 'Долгая поездка',
    from: '2027-03-10',
    to: null,
    lastEventDay: '2027-04-18'
  }
]

it('preserves Markdown and reads configured trip groups', () => {
  const source = [
    'Вступление',
    '',
    '```universe-trips',
    '[{"id":"plans","title":"Планы","trips":["next"]}]',
    '```',
    '',
    '## Тестовая поездка',
    '',
    'Заметки о поездке'
  ].join('\n')
  const parsed = parseSpaceMarkdown('travel', source)
  expect(parsed).toMatchObject({
    intro: 'Вступление',
    travelGroups: [{ id: 'plans', title: 'Планы', trips: ['next'] }],
    sections: [{ title: 'Тестовая поездка', lead: 'Заметки о поездке' }]
  })
})

it('keeps invalid trip configuration as Markdown code', () => {
  const source = '```universe-trips\n[{}]\n```'
  expect(parseSpaceMarkdown('travel', source)).toMatchObject({ intro: source })
  expect(parseSpaceMarkdown('travel', source).travelGroups).toBeUndefined()
})

it('places unlisted trips in automatic groups and ignores repeated and stale IDs', () => {
  const groups = groupSpaceTrips(
    trips,
    [
      { id: 'favourites', title: 'Избранное', trips: ['next', 'stale', 'next'] }
    ],
    '2027-04-17'
  )
  expect(
    groups.map(({ title, trips }) => [title, trips.map(({ id }) => id)])
  ).toEqual([
    ['Избранное', ['next']],
    ['Текущие и ближайшие', ['current']],
    ['2026', ['north']],
    ['2025', ['remote']]
  ])
})

it('matches an existing card title with a date suffix', () => {
  expect(matchTravelHeading('Поездка на север · апрель 2026', trips)).toEqual([
    trips[1]
  ])
})
