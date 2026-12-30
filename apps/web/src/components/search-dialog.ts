// Окно поиска: открытие по кнопке, «/» и ⌘K / Ctrl+K, клавиатура выдачи и переход к найденному блоку.

import { rowHref, type Entry, type Row } from '../lib/search'
import {
  CONTENT_SUMMARY_CHANGED,
  type ContentSummary
} from '../lib/content-cache'
import { searchableSpacePages } from '../lib/space-navigation'
import { navigateToSection } from '../lib/section-navigation'
import { pageContentVersion } from '../views/runtime'
import { SESSION_ENDED } from '../lib/private-api'
import {
  loadSearchIndex,
  resetSearchIndex,
  type SearchIndexState
} from './search-index'
import {
  renderSearchResults,
  selectSearchResult,
  type SearchResultsState,
  type SearchResultsView
} from './search-results'

const dlg = document.querySelector<HTMLDialogElement>('[data-search]')!
const input = dlg.querySelector<HTMLInputElement>('[data-search-input]')!
const list = dlg.querySelector<HTMLUListElement>('[data-search-results]')!
const note = dlg.querySelector<HTMLElement>('[data-search-note]')!
const pages: { href: string; label: string }[] = JSON.parse(dlg.dataset.pages!)
const view: SearchResultsView = { input, list, note }
const entries: Entry[] = []
const index: SearchIndexState = {
  pages,
  entries,
  request: undefined,
  pending: false,
  failed: false,
  indexedSummary: undefined
}
const results: SearchResultsState = {
  results: [],
  renderedQuery: '',
  active: 0,
  selected: undefined
}

function render() {
  renderSearchResults(view, index.entries, results, index.pending, index.failed)
}

async function load() {
  await loadSearchIndex(index, results, render)
}

function resetSearch() {
  resetSearchIndex(index, results, render)
}

function clear() {
  input.value = ''
  resetSearch()
  if (dlg.open) dlg.close()
}

function indexedPageHrefs(summary: ContentSummary, path: string) {
  return searchableSpacePages(summary, path).map((item) => item.href)
}

function sectionsChanged(prev: ContentSummary, next: ContentSummary) {
  const prevSections = prev.navigation?.sections ?? []
  const nextSections = next.navigation?.sections ?? []
  return (
    prevSections.length !== nextSections.length ||
    prevSections.some(
      (section, i) =>
        section.id !== nextSections[i]?.id ||
        section.title !== nextSections[i]?.title
    )
  )
}

function summaryChangedForSearch(prev: ContentSummary, next: ContentSummary) {
  const path = location.pathname.replace(/\/?$/, '/')
  if (Boolean(prev.supportsPhrasebook) !== Boolean(next.supportsPhrasebook))
    return true
  if (sectionsChanged(prev, next)) return true
  const prevHrefs = indexedPageHrefs(prev, path)
  const nextHrefs = indexedPageHrefs(next, path)
  if (
    prevHrefs.length !== nextHrefs.length ||
    prevHrefs.some((href, i) => href !== nextHrefs[i])
  )
    return true
  return nextHrefs.some(
    (href) => pageContentVersion(href, prev) !== pageContentVersion(href, next)
  )
}

document.addEventListener(CONTENT_SUMMARY_CHANGED, (event) => {
  const next = (event as CustomEvent<ContentSummary | null>).detail
  if (
    next &&
    dlg.open &&
    index.indexedSummary &&
    summaryChangedForSearch(index.indexedSummary, next)
  ) {
    results.selected = undefined
    void load()
  }
})
dlg.addEventListener('close', resetSearch)
document.addEventListener(SESSION_ENDED, clear)
document.addEventListener('universe:conceal', clear)
window.addEventListener('pagehide', clear)

function go(e: Row) {
  dlg.close()
  const url = new URL(rowHref(e), location.href)
  if (url.pathname === location.pathname.replace(/\/?$/, '/')) {
    // Та же страница: hashchange обработает Base.astro
    if (location.hash === url.hash)
      document.dispatchEvent(new Event('universe:reveal'))
    else location.hash = url.hash
  } else {
    if (!navigateToSection(url)) location.href = url.href
  }
}

function open() {
  if (dlg.open || document.body.dataset.surface !== 'section') return
  dlg.showModal()
  input.select()
  void load()
}

input.addEventListener('input', () => {
  results.selected = undefined
  render()
})

input.addEventListener('keydown', (ev) => {
  if (ev.isComposing || ev.keyCode === 229) return // ввод через IME: Enter подтверждает слово
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault()
    if (!results.results.length) return
    selectSearchResult(
      view,
      results,
      (results.active +
        (ev.key === 'ArrowDown' ? 1 : results.results.length - 1)) %
        results.results.length
    )
  } else if (ev.key === 'Enter') {
    const result = results.results[results.active]
    if (!result) return
    ev.preventDefault()
    go(result)
  }
})

list.addEventListener('click', (ev) => {
  const a = (ev.target as Element).closest('a')
  if (!a || ev.metaKey || ev.ctrlKey || ev.shiftKey) return // новая вкладка — как у обычной ссылки
  ev.preventDefault()
  const i = Array.from(list.children).indexOf(a.parentElement!)
  if (results.results[i]) go(results.results[i])
})
list.addEventListener('pointermove', (ev) => {
  if (ev.pointerType === 'touch') return
  const option = (ev.target as Element).closest('[role="option"]')
  if (option)
    selectSearchResult(
      view,
      results,
      Array.from(list.children).indexOf(option),
      false
    )
})

// Клик по затемнению вокруг окна закрывает его
dlg.addEventListener('click', (ev) => {
  if (ev.target === dlg) dlg.close()
})

document.querySelector('[data-search-open]')?.addEventListener('click', open)
dlg
  .querySelector('[data-search-close]')
  ?.addEventListener('click', () => dlg.close())

document.addEventListener('keydown', (ev) => {
  if (
    document.body.dataset.surface !== 'section' ||
    ev.isComposing ||
    document.querySelector('[data-nav-drawer][open], #settings-drawer[open]')
  )
    return
  // По коду клавиши: в русской раскладке ev.key — «л»
  if ((ev.metaKey || ev.ctrlKey) && ev.code === 'KeyK') {
    ev.preventDefault()
    if (dlg.open) dlg.close()
    else open()
    return
  }
  if (ev.key !== '/' || ev.metaKey || ev.ctrlKey || ev.altKey || dlg.open)
    return
  const t = ev.target as HTMLElement
  if (
    t.closest(
      'input, textarea, select, [contenteditable=""], [contenteditable="true"]'
    )
  )
    return
  ev.preventDefault()
  open()
})
