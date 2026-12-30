import { describe, expect, it } from 'vitest'
import { parseSpaceNavigation } from './content-validation'
import {
  buildSpaceNavigation,
  homeSpacePage,
  parseSpacePageId,
  searchableSpacePages,
  spacePagePath
} from './space-navigation'
import type { ContentSummary } from './content-cache'

function kindEntry(id: string, cards = 1) {
  return {
    count: 1,
    cardCount: cards,
    version: '1',
    lastUpdated: 0,
    items: [{ id, version: '1', cards }]
  }
}

describe('space navigation', () => {
  it('returns empty navigation when summary is missing or space is empty', () => {
    expect(buildSpaceNavigation(undefined, '/').items).toEqual([])
    expect(
      buildSpaceNavigation({ navigation: { sections: [], pages: [] } }, '/')
        .items
    ).toEqual([])
  })

  it('builds groups from agent-created sections, excludes the home page, and applies grouping rules', () => {
    const summary: ContentSummary = {
      navigation: {
        sections: [
          { id: 'cooking', title: 'Кулинария', sortOrder: 0, revision: 1 },
          { id: 'work', title: 'Работа', sortOrder: 1, revision: 1 },
          { id: 'empty', title: 'Пустой раздел', sortOrder: 2, revision: 1 }
        ],
        pages: [
          {
            id: 'home',
            sectionId: 'cooking',
            title: 'Главная',
            sortOrder: 0,
            revision: 1
          },
          {
            id: 'pasta',
            sectionId: 'cooking',
            title: 'Cooking',
            sortOrder: 1,
            revision: 1
          },
          {
            id: 'soups',
            sectionId: 'cooking',
            title: 'Супы',
            sortOrder: 2,
            revision: 1
          },
          {
            id: 'general',
            sectionId: 'work',
            title: 'General',
            sortOrder: 3,
            revision: 1
          },
          {
            id: 'medicine',
            sectionId: 'work',
            title: 'Medicine',
            sortOrder: 4,
            revision: 1
          },
          {
            id: 'notes',
            title: 'Заметки',
            sortOrder: 5,
            revision: 1
          }
        ]
      }
    }
    expect(homeSpacePage(summary)?.id).toBe('home')
    const model = buildSpaceNavigation(summary, '/p/pasta/')
    expect(model.home).toEqual({
      href: '/',
      label: 'Главная',
      description: '',
      icon: 'page',
      custom: true
    })
    expect(model.grouped).toBe(true)
    expect(model.groups.map((g) => g.title)).toEqual([
      'Кулинария',
      'Работа',
      ''
    ])
    expect(model.groups[0]?.multiple).toBe(true)
    expect(model.groups[1]?.multiple).toBe(true)
    expect(model.groups[2]?.multiple).toBe(false)
    expect(model.items.map((item) => item.href)).toEqual([
      '/p/pasta/',
      '/p/soups/',
      '/p/general/',
      '/p/medicine/',
      '/p/notes/'
    ])
    expect(searchableSpacePages(summary, '/')).toEqual([
      { href: '/', label: 'Главная' },
      { href: '/p/pasta/', label: 'Cooking' },
      { href: '/p/soups/', label: 'Супы' },
      { href: '/p/general/', label: 'General' },
      { href: '/p/medicine/', label: 'Medicine' },
      { href: '/p/notes/', label: 'Заметки' }
    ])
  })

  it('renders a flat list when fewer than two sections have at least two pages', () => {
    const summary: ContentSummary = {
      navigation: {
        sections: [
          { id: 'cooking', title: 'Кулинария', sortOrder: 0, revision: 1 }
        ],
        pages: [
          {
            id: 'cooking',
            sectionId: 'cooking',
            title: 'Cooking',
            sortOrder: 0,
            revision: 1
          },
          {
            id: 'soups',
            sectionId: 'cooking',
            title: 'Супы',
            sortOrder: 1,
            revision: 1
          }
        ]
      }
    }
    const model = buildSpaceNavigation(summary, '/')
    expect(model.grouped).toBe(false)
    expect(model.items.map((item) => item.href)).toEqual(['/p/soups/'])
  })

  it('surfaces flashcards when present even without dynamic pages', () => {
    const summary: ContentSummary = {
      billing: kindEntry('billing'),
      medicine: kindEntry('medicine'),
      catalog: kindEntry('cat-1', 2),
      hasFlashcards: true,
      navigation: { sections: [], pages: [] }
    }
    const model = buildSpaceNavigation(summary, '/')
    expect(model.grouped).toBe(false)
    expect(model.items.map((i) => i.href)).toEqual(['/flashcards/'])
    expect(searchableSpacePages(summary, '/')).toEqual([])
  })

  it('parses and formats dynamic space page paths and ignores prototype icon keys', () => {
    expect(spacePagePath('cooking')).toBe('/p/cooking/')
    expect(parseSpacePageId('/p/cooking/')).toBe('cooking')
    expect(parseSpacePageId('/p/moi-zametki_2/')).toBe('moi-zametki_2')
    expect(parseSpacePageId('/medicine/')).toBeUndefined()
    expect(parseSpacePageId('/p/Bad/')).toBeUndefined()
    const protoNav = buildSpaceNavigation(
      {
        navigation: {
          sections: [],
          pages: [
            {
              id: 'home',
              title: 'Home',
              icon: 'house',
              sortOrder: 0,
              revision: 1
            },
            {
              id: 'constructor',
              title: 'Constructor',
              sortOrder: 1,
              revision: 1
            },
            {
              id: 'recipes',
              title: 'Рецепты',
              icon: 'cooking-pot',
              sortOrder: 2,
              revision: 1
            },
            {
              id: 'medicine',
              title: 'Здоровье',
              icon: 'heartbeat',
              sortOrder: 3,
              revision: 1
            },
            {
              id: 'bad-icon',
              title: 'Broken',
              icon: 'Bad Icon!',
              sortOrder: 4,
              revision: 1
            }
          ]
        }
      },
      '/'
    )
    expect(protoNav.home?.icon).toBe('house')
    expect(protoNav.items[0]?.icon).toBe('page')
    expect(protoNav.items[1]?.icon).toBe('cooking-pot')
    expect(protoNav.items[2]?.icon).toBe('heartbeat')
    expect(protoNav.items[3]?.icon).toBe('page')

    const parsedNav = parseSpaceNavigation({
      sections: [],
      pages: [
        {
          id: 'recipes',
          title: 'Рецепты',
          icon: 'cooking-pot',
          sortOrder: 0,
          revision: 1
        },
        {
          id: 'travel',
          title: 'Поездки',
          icon: 123,
          description: null,
          sortOrder: 1,
          revision: 1
        }
      ]
    })
    expect(parsedNav?.pages[0]?.icon).toBe('cooking-pot')
    expect(parsedNav?.pages[1]?.icon).toBeUndefined()
    expect(parsedNav?.pages[1]?.description).toBeUndefined()
  })
})
