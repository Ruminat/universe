import type { FoldState } from '../lib/fold-state'
import { foldItems } from '../lib/search'

function folds(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-fold]'))
}

function checks(): NodeListOf<HTMLInputElement> {
  return document.querySelectorAll<HTMLInputElement>('input[data-state-key]')
}

export function setOpen(el: HTMLElement, open: boolean) {
  el.dataset.open = String(open)
  el.querySelector(':scope > .fold-head')?.setAttribute(
    'aria-expanded',
    String(open)
  )
}

// Начальную раскладку применяем без анимации, пока она ещё не видна.
export function applyFoldState(
  state: FoldState,
  previous: FoldState = {},
  animate = false
) {
  const root = document.documentElement
  if (!animate) root.classList.add('no-anim')
  for (const el of folds()) {
    const id = el.dataset.fold!
    const legacy = el.dataset.foldLegacy
    const saved = state[id] ?? (legacy ? state[legacy] : undefined)
    const wasSaved =
      Object.hasOwn(previous, id) ||
      (legacy !== undefined && Object.hasOwn(previous, legacy))
    const open =
      saved ??
      (wasSaved && el.dataset.foldDefault !== undefined
        ? el.dataset.foldDefault === 'true'
        : undefined)
    if (open === undefined || el.dataset.open === String(open)) continue
    // Поиск документов сам раскрыл найденное — не трогаем, пока он идёт.
    // Открытый здесь сейф не сворачиваем по команде с другого устройства: это заперло бы его и закрыло редактор
    if (
      el.closest('[data-fold-hold]') ||
      (el.dataset.vault === 'open' && !open)
    )
      continue
    setOpen(el, open)
  }
  if (!animate) {
    void root.offsetHeight // зафиксировать стили до возврата переходов
    root.classList.remove('no-anim')
  }
  for (const input of checks()) {
    const key = input.dataset.stateKey!
    const checked =
      state[key] ??
      (Object.hasOwn(previous, key) ? input.defaultChecked : undefined)
    if (checked !== undefined && input.checked !== checked) {
      input.checked = checked
      input.dispatchEvent(new Event('state-applied', { bubbles: true }))
    }
  }
}

function scrollMotion(): ScrollBehavior {
  return matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth'
}

interface FoldRevealDeps {
  record: (changes: FoldState) => void
  isRemoteLoaded: () => boolean
}

// Переход к результату поиска: #find=<id блока>[/<номер пункта>] (src/lib/search.ts).
// Раскрываем блок и всех его родителей (это запоминается, как обычный клик), докручиваем и подсвечиваем
export function createFoldReveal({ record, isRemoteLoaded }: FoldRevealDeps) {
  let revealedHash = ''
  let pendingItem: { hash: string; folds: string[] } | undefined

  function reveal(instant: boolean) {
    const m = /^#find=([^/]+)(?:\/(\d+))?$/.exec(location.hash)
    if (!location.hash || (instant && revealedHash === location.hash)) return
    let id: string
    try {
      id = decodeURIComponent(m?.[1] ?? location.hash.slice(1))
    } catch {
      return // испорченная ссылка
    }
    const candidates = folds()
    const fold = m
      ? (candidates.find((f) => f.dataset.fold === id) ??
        candidates.find((f) => f.dataset.foldLegacy === id))
      : candidates.find((f) => f.id === id)
    if (
      !fold ||
      (!fold.closest('.widget-phrasebook') &&
        document.querySelector('[data-content-stale]'))
    )
      return
    const item =
      m?.[2] === undefined ? undefined : foldItems(fold)[Number(m[2])]
    const waitingForTrip =
      m?.[2] !== undefined &&
      fold
        .querySelector('[data-trip-details-pending]')
        ?.closest('[data-fold]') === fold
    const target = item ?? fold
    const path: string[] = []
    // Сначала виджеты с фильтрами (Анализы, Документы, Хронология, Аллергия) показывают скрытую цель:
    // сброс фильтра «Документов» восстанавливает свою раскладку блоков, поэтому блоки раскрываем уже после
    target.dispatchEvent(new CustomEvent('search:reveal', { bubbles: true }))
    const changes: FoldState = {}
    for (
      let f: HTMLElement | null = fold;
      f;
      f = f.parentElement?.closest<HTMLElement>('[data-fold]') ?? null
    ) {
      path.push(f.dataset.fold!)
      const open = f.dataset.open === 'true'
      // Пока не пришёл снимок с сервера, даже открытый по умолчанию блок нужно записать в очередь.
      if (!isRemoteLoaded() || !open) changes[f.dataset.fold!] = true
      if (!open) setOpen(f, true)
    }
    if (Object.keys(changes).length) record(changes)
    // Загрузка маршрута начнётся только внутри раскрытой группы.
    if (waitingForTrip) {
      pendingItem = { hash: location.hash, folds: path }
      return
    }
    pendingItem = undefined
    revealedHash = location.hash
    const destination = location.href
    for (
      let d = target.parentElement?.closest('details');
      d;
      d = d.parentElement?.closest('details')
    )
      d.open = true
    const root = document.documentElement
    if (instant) root.classList.add('no-anim')
    const nav = document.querySelector<HTMLElement>('.nav')
    // Фильтры успеют обновить разметку до измерения цели.
    requestAnimationFrame(() => {
      if (!target.isConnected || destination !== location.href) {
        root.classList.remove('no-anim')
        return
      }
      const top = (nav?.getBoundingClientRect().bottom ?? 0) + 12
      const r = target.getBoundingClientRect()
      const y =
        target === fold
          ? r.top - top
          : r.top - Math.max(top, (window.innerHeight - r.height) / 3)
      window.scrollBy({ top: y, behavior: instant ? 'auto' : scrollMotion() })
      root.classList.remove('no-anim')
      // Найденный блок подсвечиваем по заголовку: вспышка всей большой карточки — слишком много
      const glow =
        target === fold
          ? (fold.querySelector<HTMLElement>(':scope > .fold-head') ?? fold)
          : target
      glow.classList.remove('search-hit')
      void glow.getBoundingClientRect()
      glow.classList.add('search-hit')
      glow.addEventListener(
        'animationend',
        () => glow.classList.remove('search-hit'),
        { once: true }
      )
    })
  }

  function clearPendingIfClosed(changes: FoldState) {
    if (
      pendingItem?.hash === location.hash &&
      pendingItem.folds.some((id) => changes[id] === false)
    ) {
      revealedHash = location.hash
      pendingItem = undefined
    }
  }

  function reset() {
    revealedHash = ''
    pendingItem = undefined
  }

  return {
    reveal,
    clearPendingIfClosed,
    reset
  }
}
