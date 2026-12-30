import { pageGroups } from './navigation-pages'
import type { ContentSummary, SpacePageSummary } from './content-cache'

export type NavIconName =
  | 'general'
  | 'medicine'
  | 'travel'
  | 'catalog'
  | 'flashcards'
  | 'random'
  | 'page'

export type NavLinkItem = {
  href: string
  label: string
  description: string
  icon: string
  custom: boolean
}

export type NavGroup = {
  id: string
  title: string
  items: NavLinkItem[]
  multiple: boolean
}

export type SpaceNavigationModel = {
  groups: NavGroup[]
  grouped: boolean
  items: NavLinkItem[]
  home: NavLinkItem | undefined
}

const spacePagePattern = /^\/p\/([a-z0-9][a-z0-9_-]{0,79})\/$/

const knownNavIcons: Partial<Record<string, NavIconName>> = {
  general: 'general',
  medicine: 'medicine',
  travel: 'travel',
  catalog: 'catalog',
  flashcards: 'flashcards',
  random: 'random'
}

const validPageIcon = /^[a-z0-9-]{1,64}$/

function spacePageIcon(id: string, icon?: string): string {
  const custom = typeof icon === 'string' ? icon.trim() : ''
  if (custom && validPageIcon.test(custom)) return custom
  return Object.hasOwn(knownNavIcons, id)
    ? (knownNavIcons[id] ?? 'page')
    : 'page'
}

export function spacePagePath(id: string) {
  return `/p/${id}/`
}

export function parseSpacePageId(path: string): string | undefined {
  const match = spacePagePattern.exec(path)
  return match?.[1]
}

export function findSpacePageSummary(
  summary: ContentSummary | undefined,
  id: string
): SpacePageSummary | undefined {
  return summary?.navigation?.pages.find((page) => page.id === id)
}

export function homeSpacePage(
  summary: ContentSummary | undefined
): SpacePageSummary | undefined {
  return summary?.navigation?.pages?.[0]
}

export function buildSpaceNavigation(
  summary: ContentSummary | undefined,
  currentPath: string
): SpaceNavigationModel {
  if (!summary)
    return { groups: [], grouped: false, items: [], home: undefined }

  const rawGroups: { id: string; title: string; items: NavLinkItem[] }[] = []
  const groupByTitle = new Map<string, (typeof rawGroups)[number]>()

  function addGroup(id: string, title: string, items: NavLinkItem[]) {
    if (items.length === 0) return
    const existing = title ? groupByTitle.get(title) : undefined
    if (existing) {
      existing.items.push(...items)
      return
    }
    const group = { id, title, items: [...items] }
    rawGroups.push(group)
    if (title) groupByTitle.set(title, group)
  }

  // Dynamic sections and pages (first page lives on `/`, reached via the logo).
  const sections = summary.navigation?.sections ?? []
  const pages = summary.navigation?.pages ?? []
  const homePage = homeSpacePage(summary)
  const homeId = homePage?.id
  const home = homePage
    ? {
        href: '/',
        label: homePage.title,
        description: homePage.description ?? '',
        icon: spacePageIcon(homePage.id, homePage.icon),
        custom: true
      }
    : undefined
  const sectionIds = new Set(sections.map((section) => section.id))
  const pagesBySection = new Map<string, NavLinkItem[]>()
  const ungrouped: NavLinkItem[] = []

  for (const page of pages) {
    if (page.id === homeId) continue
    const item: NavLinkItem = {
      href: spacePagePath(page.id),
      label: page.title,
      description: page.description ?? '',
      icon: spacePageIcon(page.id, page.icon),
      custom: true
    }
    if (page.sectionId && sectionIds.has(page.sectionId)) {
      const bucket = pagesBySection.get(page.sectionId)
      if (bucket) bucket.push(item)
      else pagesBySection.set(page.sectionId, [item])
    } else {
      ungrouped.push(item)
    }
  }

  for (const section of sections) {
    const items = pagesBySection.get(section.id)
    if (items && items.length > 0)
      addGroup(`section-${section.id}`, section.title, items)
  }

  if (ungrouped.length > 0) addGroup('ungrouped', '', ungrouped)

  // Interactive built-in pages (Flashcards).
  for (const [index, group] of pageGroups.entries()) {
    const items: NavLinkItem[] = []
    for (const page of group.pages) {
      if (
        page.href === '/flashcards/' &&
        (currentPath === '/flashcards/' || Boolean(summary.hasFlashcards))
      ) {
        items.push({
          href: page.href,
          label: page.label,
          description: page.description,
          icon: page.icon,
          custom: false
        })
      }
    }
    addGroup(`builtin-${index}`, group.title, items)
  }

  const groups: NavGroup[] = rawGroups.map((group) => ({
    ...group,
    multiple: Boolean(group.title) && group.items.length >= 2
  }))
  const multipleCount = groups.filter((group) => group.multiple).length
  const items = groups.flatMap((group) => group.items)
  return {
    groups,
    grouped: multipleCount >= 2,
    items,
    home:
      home ??
      (items.length
        ? {
            href: '/',
            label: 'Universe',
            description: '',
            icon: 'general',
            custom: false
          }
        : undefined)
  }
}

export function searchableSpacePages(
  summary: ContentSummary | undefined,
  currentPath: string
): { href: string; label: string }[] {
  if (!summary) return []
  const result: { href: string; label: string }[] = []
  const home = homeSpacePage(summary)
  if (home) result.push({ href: '/', label: home.title })
  for (const item of buildSpaceNavigation(summary, currentPath).items) {
    if (item.href !== '/flashcards/')
      result.push({ href: item.href, label: item.label })
  }
  return result
}
