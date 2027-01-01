// Поиск по сайту: индекс собирается из представлений, заполненных авторизованными данными API.
// Результат — блок (Fold) или пункт внутри него: строка списка (li без вложенных li) или элемент с data-search-item.
// Ссылка на результат: <страница>#find=<id блока>[/<номер пункта>]; раскрывает и подсвечивает скрипт в Base.astro.

export const ITEM_SELECTOR = 'li:not(:has(li)), [data-search-item]'
const SKIP =
  'script, style, svg, template, .sr-only, .fold-head, output, .phrase-skeleton, [data-trip-details-pending]'

export interface Entry {
  href: string
  page: string
  path: string[] // заголовки родительских блоков
  title: string
  summary: string
  text: string
  item: boolean
  hay: string // всё вместе, нормализованное
}

export const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е')
const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

// Пункты блока — только его собственные, без пунктов вложенных блоков
export function foldItems(fold: Element): Element[] {
  const items = Array.from(fold.querySelectorAll(ITEM_SELECTOR)).filter(
    (el) =>
      el.closest('[data-fold]') === fold &&
      !el.parentElement?.closest(ITEM_SELECTOR)
  )
  // Индексы в ссылках на пункты поездки сохраняют порядок исходных данных.
  if (items[0]?.hasAttribute('data-search-index'))
    items.sort(
      (a, b) =>
        Number(a.getAttribute('data-search-index')) -
        Number(b.getAttribute('data-search-index'))
    )
  return items
}

function textOf(root: Element, fold: Element, skipItems: boolean): string {
  const doc = root.ownerDocument
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const parts: string[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement
    if (!el || el.closest(SKIP) || el.closest('[data-fold]') !== fold) continue
    if (skipItems && el.closest(ITEM_SELECTOR)) continue
    parts.push(n.textContent ?? '')
  }
  return squash(parts.join(' '))
}

// Название пункта — первый дочерний элемент с текстом (название документа, показателя), остальное — описание.
// Если текст пункта начинается не с элемента — весь текст и есть название
function splitItem(el: Element, fold: Element, full: string): [string, string] {
  for (const child of Array.from(el.children)) {
    const head = textOf(child, fold, false)
    if (!head) continue
    if (head === full || !full.startsWith(head)) break
    return [head, full.slice(head.length).trim()]
  }
  return [full, '']
}

export function indexDocument(
  doc: Document | HTMLElement,
  href: string,
  page: string
): Entry[] {
  const out: Entry[] = []
  for (const fold of Array.from(
    doc.querySelectorAll<HTMLElement>('main [data-fold]')
  )) {
    if (fold.closest('.vault-card')) continue // сейф: содержимого в HTML нет, а заголовок искать незачем
    const id = fold.dataset.fold!
    const head = fold.querySelector(':scope > .fold-head')
    const title = squash(head?.querySelector('.fold-title')?.textContent ?? '')
    // Даты блока (поездки) — в начало сводки: по ним тоже ищут
    const summary = ['.fold-date', '.fold-summary']
      .map((s) => squash(head?.querySelector(s)?.textContent ?? ''))
      .filter(Boolean)
      .join(' · ')
    const path: string[] = []
    for (
      let p = fold.parentElement?.closest('[data-fold]');
      p;
      p = p.parentElement?.closest('[data-fold]')
    ) {
      path.unshift(
        squash(
          p.querySelector(':scope > .fold-head .fold-title')?.textContent ?? ''
        )
      )
    }
    const text = textOf(fold, fold, true)
    out.push({
      href: `${href}#find=${encodeURIComponent(id)}`,
      page,
      path,
      title,
      summary,
      text,
      item: false,
      hay: norm(`${title} ${summary} ${text}`)
    })
    foldItems(fold).forEach((el, i) => {
      const t = textOf(el, fold, false)
      if (!t) return
      const [name, rest] = splitItem(el, fold, t)
      out.push({
        href: `${href}#find=${encodeURIComponent(id)}/${i}`,
        page,
        path: [...path, title],
        title: name,
        summary: rest,
        text: '',
        item: true,
        hay: norm(t)
      })
    })
  }
  return out
}

const wordStart = (hay: string, at: number) =>
  at === 0 || /[\s(«"'\-—–·.,/]/.test(hay.charAt(at - 1))

export function search(
  entries: Entry[],
  query: string,
  limit = Infinity
): Entry[] {
  const tokens = norm(query).split(/\s+/).filter(Boolean)
  if (!tokens.length) return []
  const scored: { e: Entry; score: number }[] = []
  for (const e of entries) {
    let score = 0
    const title = norm(e.title)
    const summary = norm(e.summary)
    let ok = true
    for (const t of tokens) {
      const at = e.hay.indexOf(t)
      if (at < 0) {
        ok = false
        break
      }
      const ti = title.indexOf(t)
      score +=
        ti >= 0 ? (wordStart(title, ti) ? 4 : 3) : summary.includes(t) ? 2 : 1
      if (wordStart(e.hay, at)) score += 0.5
    }
    if (!ok) continue
    if (!e.item) score += 0.5 // блок с тем же совпадением — выше его пунктов
    scored.push({ e, score })
  }
  return scored
    .sort((a, b) => b.score - a.score || a.e.title.length - b.e.title.length)
    .slice(0, limit)
    .map((s) => s.e)
}

// Строка выдачи: результат или «ещё N» вместо лишних пунктов одного блока
export type Row =
  | { more: false; e: Entry }
  | { more: true; n: number; href: string; page: string; path: string[] }

export const rowHref = (row: Row): string => (row.more ? row.href : row.e.href)

// Пунктов одного блока — не больше perBlock (серии сканов не вытесняют остальное), остальные — строкой «ещё N»
export function rows(results: Entry[], perBlock = 3, limit = 40): Row[] {
  const block = (e: Entry) => e.href.replace(/\/\d+$/, '')
  const total = new Map<string, number>()
  for (const e of results)
    if (e.item) total.set(block(e), (total.get(block(e)) ?? 0) + 1)
  const shown = new Map<string, number>()
  const out: Row[] = []
  for (const e of results) {
    if (out.length >= limit) break
    if (!e.item) {
      out.push({ more: false, e })
      continue
    }
    const b = block(e)
    const k = (shown.get(b) ?? 0) + 1
    shown.set(b, k)
    if (k <= perBlock) out.push({ more: false, e })
    if (k === perBlock && total.get(b)! > perBlock)
      out.push({
        more: true,
        n: total.get(b)! - perBlock,
        href: b,
        page: e.page,
        path: e.path
      })
  }
  return out
}

// Кусок текста вокруг первого совпадения
export function snippet(text: string, query: string, radius = 60): string {
  const tokens = norm(query).split(/\s+/).filter(Boolean)
  const n = norm(text)
  const at = Math.min(
    ...tokens.map((t) => n.indexOf(t)).filter((i) => i >= 0),
    Infinity
  )
  if (!Number.isFinite(at) || text.length <= radius * 2)
    return text.length > radius * 2 ? `${text.slice(0, radius * 2)}…` : text
  const from = Math.max(0, at - radius)
  const to = Math.min(text.length, at + radius)
  return `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`
}

// Разметка подсветки: куски текста и флаг «совпадение» (рисуется через textContent, без HTML)
export function marks(
  text: string,
  query: string
): { s: string; hit: boolean }[] {
  const tokens = norm(query).split(/\s+/).filter(Boolean)
  const n = norm(text)
  const hit = Array.from({ length: text.length }, () => false)
  for (const t of tokens) {
    for (let i = n.indexOf(t); i >= 0; i = n.indexOf(t, i + 1))
      hit.fill(true, i, i + t.length)
  }
  const out: { s: string; hit: boolean }[] = []
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1]
    const s = text.charAt(i)
    const matched = hit[i] ?? false
    if (last && last.hit === matched) last.s += s
    else out.push({ s, hit: matched })
  }
  return out
}
