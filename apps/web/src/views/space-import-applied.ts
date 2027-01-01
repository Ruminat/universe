import {
  currentContentSummary,
  invalidateContentSummary,
  type ContentSummary
} from '../lib/content-cache'
import {
  currentSectionPath,
  navigateToSection
} from '../lib/section-navigation'
import {
  homeSpacePage,
  parseSpacePageId,
  spacePagePath
} from '../lib/space-navigation'
import type {
  SpaceImportApplyResult,
  SpaceImportPlan
} from '../lib/space-import'
import { showToast } from '../lib/toast'

function pluralize(count: number, one: string, few: string, many: string) {
  const mod100 = count % 100
  const mod10 = count % 10
  if (mod100 >= 11 && mod100 <= 14) return many
  if (mod10 === 1) return one
  if (mod10 >= 2 && mod10 <= 4) return few
  return many
}

export type SpaceImportChangeCounts = {
  pagesCreated: number
  pagesUpdated: number
  pagesDeleted: number
  sectionsSaved: number
  sectionsDeleted: number
}

export function countSpaceImportChanges(
  result: SpaceImportApplyResult
): SpaceImportChangeCounts {
  return {
    pagesCreated: result.createdPageIds.length,
    pagesUpdated: result.updatedPageIds.length,
    pagesDeleted: result.pagesDeleted,
    sectionsSaved: result.sectionsSaved,
    sectionsDeleted: result.sectionsDeleted
  }
}

export function formatSpaceImportToast(counts: SpaceImportChangeCounts) {
  const parts: string[] = []
  if (counts.pagesCreated > 0) {
    parts.push(
      `${pluralize(counts.pagesCreated, 'создана', 'созданы', 'создано')} ${counts.pagesCreated} ${pluralize(counts.pagesCreated, 'страница', 'страницы', 'страниц')}`
    )
  }
  if (counts.pagesUpdated > 0) {
    parts.push(
      `${pluralize(counts.pagesUpdated, 'обновлена', 'обновлены', 'обновлено')} ${counts.pagesUpdated} ${pluralize(counts.pagesUpdated, 'страница', 'страницы', 'страниц')}`
    )
  }
  if (counts.pagesDeleted > 0) {
    parts.push(
      `${pluralize(counts.pagesDeleted, 'удалена', 'удалены', 'удалено')} ${counts.pagesDeleted} ${pluralize(counts.pagesDeleted, 'страница', 'страницы', 'страниц')}`
    )
  }
  if (
    counts.sectionsSaved > 0 &&
    counts.pagesCreated + counts.pagesUpdated === 0
  ) {
    parts.push(
      `${pluralize(counts.sectionsSaved, 'сохранён', 'сохранены', 'сохранено')} ${counts.sectionsSaved} ${pluralize(counts.sectionsSaved, 'раздел', 'раздела', 'разделов')}`
    )
  }
  if (
    counts.sectionsDeleted > 0 &&
    counts.pagesCreated + counts.pagesUpdated + counts.pagesDeleted === 0
  ) {
    parts.push(
      `${pluralize(counts.sectionsDeleted, 'удалён', 'удалены', 'удалено')} ${counts.sectionsDeleted} ${pluralize(counts.sectionsDeleted, 'раздел', 'раздела', 'разделов')}`
    )
  }
  if (parts.length === 0) return 'Страницы обновлены'
  const text = parts.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function pathForPage(id: string, summary: ContentSummary | undefined) {
  return homeSpacePage(summary)?.id === id ? '/' : spacePagePath(id)
}

export function spaceImportDestination(options: {
  currentPath: string
  previous: ContentSummary | undefined
  next: ContentSummary | undefined
  plan: SpaceImportPlan
  result: SpaceImportApplyResult
}): string | undefined {
  if (options.result.createdPageIds.length === 1) {
    return pathForPage(
      options.result.createdPageIds[0]!,
      options.next ?? options.previous
    )
  }
  const currentId =
    options.currentPath === '/'
      ? homeSpacePage(options.previous)?.id
      : parseSpacePageId(options.currentPath)
  if (currentId && options.plan.deletePages.includes(currentId)) return '/'
  return undefined
}

export async function finishSpaceImportApplied(options: {
  result: SpaceImportApplyResult
  plan: SpaceImportPlan
  previous: ContentSummary | undefined
  isCurrentSession: () => boolean
}) {
  const { previous } = options
  const currentPath = currentSectionPath()
  invalidateContentSummary()
  const next = await currentContentSummary(AbortSignal.timeout(8_000)).catch(
    () => undefined
  )
  if (!options.isCurrentSession()) return
  showToast(formatSpaceImportToast(countSpaceImportChanges(options.result)))
  const destination = spaceImportDestination({
    currentPath,
    previous,
    next,
    plan: options.plan,
    result: options.result
  })
  if (destination) {
    navigateToSection(new URL(destination, location.origin))
  }
  document.dispatchEvent(new Event('universe:space-imported'))
}
