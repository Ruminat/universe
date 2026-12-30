import type { ReactNode } from 'react'
import type { ContentSummary, Page } from '../lib/content-cache'
import {
  buildSpaceNavigation,
  findSpacePageSummary,
  homeSpacePage,
  parseSpacePageId,
  type SpaceNavigationModel
} from '../lib/space-navigation'
import type { FlashcardStudy } from './Flashcards'

export const loadPageModule = {
  '/flashcards/': () => import('./Flashcards')
}

export function isPage(path: string): path is Page {
  return path === '/' || path === '/flashcards/'
}

export function pageContentVersion(
  path: string,
  summary: ContentSummary | undefined
) {
  const spacePageId = parseSpacePageId(path)
  if (summary && spacePageId) {
    const meta = findSpacePageSummary(summary, spacePageId)
    return meta
      ? `space:${meta.id}:${meta.revision}:${meta.updatedAt ?? 0}`
      : undefined
  }
  if (summary && path === '/') {
    const nav = buildSpaceNavigation(summary, '/')
    const home = homeSpacePage(summary)
    return JSON.stringify([
      'space-overview',
      summary.version ?? null,
      Boolean(summary.hasFlashcards),
      Boolean(summary.hasPrivateCards),
      home
        ? [
            home.id,
            home.title,
            home.description ?? '',
            home.revision,
            home.updatedAt ?? 0
          ]
        : null,
      nav.groups.map((group) => [
        group.id,
        group.title,
        group.items.map((item) => [item.href, item.label, item.description])
      ])
    ])
  }
  return undefined
}

export type HomeViewData = {
  nav: SpaceNavigationModel
  home: {
    id: string
    title: string
    description: string
    revision: number
    updatedAt: number
  } | null
  hasFlashcards: boolean
}

export type ContentView = (
  | { data: FlashcardStudy; element: ReactNode }
  | { data: HomeViewData; element: ReactNode }
) & {
  version: string | undefined
}
