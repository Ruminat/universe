// Загрузка индекса поиска: страницы через API, повтор при конфликте сводки, отмена предыдущего запроса.

import { rowHref, type Entry, type Row } from '../lib/search'
import {
  currentContentSummary,
  invalidateContentSummary,
  type ContentSummary
} from '../lib/content-cache'
import { searchableSpacePages } from '../lib/space-navigation'
import { indexView, pageContentVersion } from '../views/runtime'
import { PrivateAPIError } from '../lib/private-api'

export interface SearchIndexState {
  pages: { href: string; label: string }[]
  entries: Entry[]
  request: AbortController | undefined
  pending: boolean
  failed: boolean
  indexedSummary: ContentSummary | undefined
}

export interface SearchSelection {
  selected: Row | undefined
}

export async function loadSearchIndex(
  index: SearchIndexState,
  selection: SearchSelection,
  render: () => void
) {
  index.request?.abort()
  const current = new AbortController()
  index.request = current
  index.entries.length = 0
  index.pending = true
  index.failed = false
  render()
  const completed = new Map<
    string,
    { version: string | undefined; rows: Entry[] }
  >()
  const path = location.pathname.replace(/\/?$/, '/')
  const ordered = index.pages.toSorted(
    (a, b) => Number(b.href === path) - Number(a.href === path)
  )
  const deadline = (signal: AbortSignal) =>
    AbortSignal.any([signal, AbortSignal.timeout(10_000)])

  async function indexSnapshot(
    summary: ContentSummary | undefined,
    retryConflict: boolean
  ) {
    const pass = new AbortController()
    const signal = AbortSignal.any([current.signal, pass.signal])
    const activePages = summary ? searchableSpacePages(summary, path) : ordered
    const queue = activePages
      .toSorted((a, b) => Number(b.href === path) - Number(a.href === path))
      .filter(({ href }) => {
        const version = pageContentVersion(href, summary)
        if (version !== undefined && completed.get(href)?.version === version)
          return false
        if (
          completed.delete(href) &&
          selection.selected &&
          new URL(rowHref(selection.selected), location.href).pathname === href
        )
          selection.selected = undefined
        return true
      })
    const indexedPages = new Map<string, Entry[]>()
    for (const [href, result] of completed) indexedPages.set(href, result.rows)
    const publish = () => {
      index.entries.length = 0
      for (const rows of indexedPages.values()) index.entries.push(...rows)
      render()
    }
    index.failed = false
    publish()
    async function indexNextPages() {
      while (!signal.aborted) {
        const page = queue.shift()
        if (!page) return
        try {
          const indexed = await indexView(
            page.href,
            page.label,
            summary,
            deadline(signal),
            (rows) => {
              if (signal.aborted) return
              indexedPages.set(page.href, rows)
              publish()
            }
          )
          if (signal.aborted) return
          completed.set(page.href, {
            version: pageContentVersion(page.href, summary),
            rows: indexed
          })
          indexedPages.set(page.href, indexed)
          publish()
        } catch (error) {
          if (signal.aborted) return
          if (
            retryConflict &&
            error instanceof PrivateAPIError &&
            error.status === 409
          )
            throw error
          index.failed = true
        }
      }
    }
    try {
      await Promise.all([indexNextPages(), indexNextPages()])
    } finally {
      pass.abort()
    }
  }

  try {
    for (const retryConflict of [true, false]) {
      index.indexedSummary = undefined
      const summary = await currentContentSummary(deadline(current.signal))
      if (current.signal.aborted) return
      try {
        index.indexedSummary = summary
        await indexSnapshot(summary, retryConflict)
        break
      } catch (error) {
        if (!(
          error instanceof PrivateAPIError &&
          error.status === 409 &&
          retryConflict
        ))
          throw error
        invalidateContentSummary(summary)
      }
    }
  } catch {
    if (index.request === current) index.failed = true
  }
  if (index.request !== current) return
  index.request = undefined
  index.pending = false
  render()
}

export function resetSearchIndex(
  index: SearchIndexState,
  selection: SearchSelection,
  render: () => void
) {
  index.indexedSummary = undefined
  index.request?.abort()
  index.request = undefined
  index.entries.length = 0
  selection.selected = undefined
  index.pending = false
  index.failed = false
  render()
}
