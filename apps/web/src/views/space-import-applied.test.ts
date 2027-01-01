import { describe, expect, it } from 'vitest'
import type { ContentSummary } from '../lib/content-cache'
import type {
  SpaceImportApplyResult,
  SpaceImportPlan
} from '../lib/space-import'
import {
  countSpaceImportChanges,
  formatSpaceImportToast,
  spaceImportDestination
} from './space-import-applied'

function summary(pages: { id: string; title: string }[]): ContentSummary {
  return {
    navigation: {
      sections: [],
      pages: pages.map((page, index) => ({
        ...page,
        sortOrder: index,
        revision: 1
      }))
    }
  }
}

const emptyPlan: SpaceImportPlan = {
  sections: [],
  pages: [],
  deletePages: [],
  deleteSections: []
}

const emptyResult: SpaceImportApplyResult = {
  sectionsSaved: 0,
  pagesSaved: 0,
  pagesDeleted: 0,
  sectionsDeleted: 0,
  createdPageIds: [],
  updatedPageIds: []
}

describe('formatSpaceImportToast', () => {
  it('names created and updated pages with Russian plural forms', () => {
    expect(
      formatSpaceImportToast({
        pagesCreated: 1,
        pagesUpdated: 2,
        pagesDeleted: 0,
        sectionsSaved: 0,
        sectionsDeleted: 0
      })
    ).toBe('Создана 1 страница, обновлены 2 страницы')
  })

  it('falls back when the plan only rearranged existing data', () => {
    expect(
      formatSpaceImportToast({
        pagesCreated: 0,
        pagesUpdated: 0,
        pagesDeleted: 0,
        sectionsSaved: 0,
        sectionsDeleted: 0
      })
    ).toBe('Страницы обновлены')
  })
})

describe('countSpaceImportChanges', () => {
  it('counts pages recorded by the import itself', () => {
    expect(
      countSpaceImportChanges({
        ...emptyResult,
        pagesSaved: 2,
        createdPageIds: ['novaya'],
        updatedPageIds: ['home']
      })
    ).toEqual({
      pagesCreated: 1,
      pagesUpdated: 1,
      pagesDeleted: 0,
      sectionsSaved: 0,
      sectionsDeleted: 0
    })
  })
})

describe('spaceImportDestination', () => {
  it('opens the single created page', () => {
    expect(
      spaceImportDestination({
        currentPath: '/',
        previous: summary([{ id: 'home', title: 'Дом' }]),
        next: summary([
          { id: 'home', title: 'Дом' },
          { id: 'notes', title: 'Заметки' }
        ]),
        plan: { ...emptyPlan, pages: [{ id: 'notes', title: 'Заметки' }] },
        result: {
          ...emptyResult,
          pagesSaved: 1,
          createdPageIds: ['notes'],
          firstPageId: 'notes'
        }
      })
    ).toBe('/p/notes/')
  })

  it('does not open a page created outside this import', () => {
    expect(
      spaceImportDestination({
        currentPath: '/p/home/',
        previous: summary([{ id: 'home', title: 'Дом' }]),
        next: summary([
          { id: 'home', title: 'Дом' },
          { id: 'other', title: 'Чужая' }
        ]),
        plan: { ...emptyPlan, pages: [{ id: 'home', title: 'Дом' }] },
        result: {
          ...emptyResult,
          pagesSaved: 1,
          updatedPageIds: ['home']
        }
      })
    ).toBeUndefined()
  })

  it('leaves the current page when it was deleted', () => {
    expect(
      spaceImportDestination({
        currentPath: '/p/notes/',
        previous: summary([
          { id: 'home', title: 'Дом' },
          { id: 'notes', title: 'Заметки' }
        ]),
        next: summary([{ id: 'home', title: 'Дом' }]),
        plan: { ...emptyPlan, deletePages: ['notes'] },
        result: { ...emptyResult, pagesDeleted: 1 }
      })
    ).toBe('/')
  })

  it('stays put when several pages were created', () => {
    expect(
      spaceImportDestination({
        currentPath: '/',
        previous: summary([{ id: 'home', title: 'Дом' }]),
        next: summary([
          { id: 'home', title: 'Дом' },
          { id: 'a', title: 'A' },
          { id: 'b', title: 'B' }
        ]),
        plan: {
          ...emptyPlan,
          pages: [
            { id: 'a', title: 'A' },
            { id: 'b', title: 'B' }
          ]
        },
        result: {
          ...emptyResult,
          pagesSaved: 2,
          createdPageIds: ['a', 'b']
        }
      })
    ).toBeUndefined()
  })
})
