// Отрисовка выдачи поиска: строки списка, подсветка совпадений и выбор активной строки.

import {
  marks,
  norm,
  rowHref,
  rows,
  search,
  snippet,
  type Entry,
  type Row
} from '../lib/search'

export interface SearchResultsView {
  input: HTMLInputElement
  list: HTMLUListElement
  note: HTMLElement
}

export interface SearchResultsState {
  results: Row[]
  renderedQuery: string
  active: number
  selected: Row | undefined
}

const rowKey = (row: Row) => (row.more ? 'more:' : '') + rowHref(row)

const hits = (s: string, q: string) =>
  norm(q)
    .split(/\s+/)
    .some((t) => t && norm(s).includes(t))

function line(cls: string, text: string, q: string) {
  const el = document.createElement('span')
  el.className = cls
  for (const m of marks(text, q)) {
    if (!m.hit) el.append(m.s)
    else {
      const b = document.createElement('mark')
      b.textContent = m.s
      el.append(b)
    }
  }
  return el
}

export function renderSearchResults(
  view: SearchResultsView,
  entries: Entry[],
  state: SearchResultsState,
  pending: boolean,
  failed: boolean
) {
  const { input, list, note } = view
  const q = input.value.trim()
  const sameQuery = state.renderedQuery === q
  const ranked = rows(search(entries, q), 3, Infinity)
  const byKey = new Map(ranked.map((row) => [rowKey(row), row]))
  const ordered: Row[] = []
  if (sameQuery) {
    // Keep existing rows in place while other pages are being indexed.
    for (const row of state.results) {
      const key = rowKey(row)
      const next = byKey.get(key)
      if (next) ordered.push(next)
      byKey.delete(key)
    }
  } else state.renderedQuery = q
  ordered.push(...byKey.values())
  state.results = ordered.slice(0, 40)
  const selectedKey = state.selected && rowKey(state.selected)
  state.active = Math.max(
    0,
    state.results.findIndex((row) => rowKey(row) === selectedKey)
  )
  state.selected =
    selectedKey === undefined ? undefined : state.results[state.active]

  const existing = new Map(
    sameQuery
      ? Array.from(
          list.querySelectorAll<HTMLLIElement>(':scope > li'),
          (el) => [el.dataset.result!, el] as const
        )
      : []
  )
  if (!sameQuery) list.replaceChildren()
  state.results.forEach((r, i) => {
    const key = rowKey(r)
    let li = existing.get(key)
    existing.delete(key)
    if (!li) {
      li = document.createElement('li')
      li.dataset.result = key
    }
    li.id = `search-r${i}`
    li.setAttribute('role', 'option')
    li.setAttribute('aria-selected', String(i === state.active))
    const a = li.querySelector('a') ?? document.createElement('a')
    a.href = rowHref(r)
    a.tabIndex = -1
    const e = r.more ? undefined : r.e
    const path = r.more ? r.path.slice(0, -1) : r.e.path
    const destination = [r.more ? r.page : r.e.page, ...path].join(' › ')
    const label = e?.item ? 'Запись' : path.length ? 'Подраздел' : 'Карточка'
    const title = r.more ? (r.path.at(-1) ?? destination) : r.e.title
    const sub = e && (hits(e.summary, q) || !e.text ? e.summary : e.text)
    const description = r.more
      ? `Открыть ${path.length ? 'подраздел' : 'карточку'} · ещё совпадений: ${r.n}`
      : sub
        ? snippet(sub, q)
        : ''
    const signature = JSON.stringify([destination, label, title, description])
    if (a.dataset.display !== signature) {
      a.dataset.display = signature
      const meta = document.createElement('span')
      meta.className = 'r-meta'
      meta.append(line('r-where', destination, ''), line('r-kind', label, ''))
      a.replaceChildren(meta, line('r-title', snippet(title, q, 70), q))
      if (description) a.append(line('r-sub', description, r.more ? '' : q))
    }
    if (!a.parentElement) li.append(a)
    if (list.children[i] !== li) list.insertBefore(li, list.children[i] ?? null)
  })
  for (const li of existing.values()) li.remove()
  input.setAttribute('aria-expanded', String(state.results.length > 0))
  if (state.results.length)
    input.setAttribute('aria-activedescendant', `search-r${state.active}`)
  else input.removeAttribute('aria-activedescendant')
  note.textContent = !q
    ? ''
    : pending
      ? 'Загружаю остальные страницы…'
      : failed
        ? `Не все страницы загрузились — поиск неполный.${state.results.length ? '' : ' Ничего не нашлось'}`
        : state.results.length
          ? ''
          : 'Ничего не нашлось'
}

export function selectSearchResult(
  view: SearchResultsView,
  state: SearchResultsState,
  i: number,
  keyboard = true
) {
  const { input, list } = view
  state.selected = state.results[i]
  if (i === state.active) return
  list.children[state.active]?.setAttribute('aria-selected', 'false')
  state.active = i
  const li = list.children[state.active]
  li?.setAttribute('aria-selected', 'true')
  if (keyboard) li?.scrollIntoView({ block: 'nearest' })
  input.setAttribute('aria-activedescendant', `search-r${state.active}`)
}
