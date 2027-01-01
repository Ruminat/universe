import { createRoot } from 'react-dom/client'
import type { ContentSummary } from '../lib/content-cache'
import { homeSpacePage, parseSpacePageId } from '../lib/space-navigation'
import type { Entry } from '../lib/search'
import { renderView } from './card-renderer'
import { indexSpacePageRoot } from './space-page-index'

function foldIsOpen(fold: Element | null) {
  return fold instanceof HTMLElement && fold.dataset.open === 'true'
}

function widgetStillLoading(root: ParentNode) {
  for (const node of Array.from(root.querySelectorAll('output'))) {
    const fold = node.closest('[data-fold]')
    if (
      (node.classList.contains('phrase-skeleton') ||
        node.hasAttribute('data-trip-details-pending') ||
        node.closest('[data-trip-details-pending]')) &&
      fold &&
      !foldIsOpen(fold)
    )
      continue
    const text = node.textContent ?? ''
    if (
      node.classList.contains('phrase-skeleton') ||
      node.hasAttribute('data-trip-details-pending') ||
      Boolean(node.closest('[data-trip-details-pending]')) ||
      text.startsWith('Загружаем') ||
      text.startsWith('Открываем')
    )
      return true
  }
  for (const pending of Array.from(
    root.querySelectorAll('[data-trip-details-pending]')
  )) {
    const fold = pending.closest('[data-fold]')
    if (fold && !foldIsOpen(fold)) continue
    return true
  }
  return false
}

function waitForTick(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, 40)
    signal.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timer)
        resolve()
      },
      { once: true }
    )
  })
}

async function waitForPage(root: HTMLElement, signal: AbortSignal) {
  while (!signal.aborted && !root.querySelector('[data-space-page]'))
    await waitForTick(signal)
  signal.throwIfAborted()
}

export async function indexView(
  path: string,
  label: string,
  summary: ContentSummary | undefined,
  signal: AbortSignal,
  onProgress?: (entries: Entry[]) => void
) {
  const spacePageId =
    path === '/' ? homeSpacePage(summary)?.id : parseSpacePageId(path)
  if (!spacePageId) return []
  const { default: SpacePage, loadSpacePage } = await import('./SpacePage')
  const page = await loadSpacePage(spacePageId, signal)
  if (!page) return []
  const host = document.createElement('div')
  const main = document.createElement('main')
  host.append(main)
  const root = createRoot(main)
  const title = page.title || label
  const description = page.description?.trim() ?? ''
  const sectionTitle = page.sectionId
    ? summary?.navigation?.sections.find((s) => s.id === page.sectionId)?.title
    : undefined
  const snapshot = () =>
    indexSpacePageRoot(host, path, sectionTitle || title, title, description)
  try {
    renderView(root, <SpacePage page={page} summary={summary} />)
    await waitForPage(main, signal)
    let entries = snapshot()
    onProgress?.(entries)
    while (!signal.aborted && widgetStillLoading(main)) {
      await waitForTick(signal)
      const next = snapshot()
      if (JSON.stringify(next) !== JSON.stringify(entries)) {
        entries = next
        onProgress?.(entries)
      }
    }
    signal.throwIfAborted()
    entries = snapshot()
    onProgress?.(entries)
    return entries
  } finally {
    root.unmount()
  }
}
