import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import {
  saveCachedLayout,
  type ContentSummary,
  type Page
} from '../lib/content-cache'
import { CHANGED_EVENT, type FoldState } from '../lib/fold-state'
import {
  matchesCardLayout,
  measureCardLayout,
  releaseSettledCards,
  reserveLoadingCards,
  type CardLayout
} from './card-layout'
import {
  ContentSkeleton,
  MeasuredSkeleton,
  SkeletonCard
} from './content-layout'

type SkeletonControllerOptions = {
  path: Page | '/login'
  container: HTMLElement
  view: HTMLElement
  skeleton: HTMLElement
  feedback: HTMLElement
  hasDisplayed: () => boolean
  isPartialContent: () => boolean
  getPendingCardRoot: (id: string) => ReturnType<typeof createRoot> | undefined
}

export function createSkeletonController({
  path,
  container,
  view,
  skeleton,
  feedback,
  hasDisplayed,
  isPartialContent,
  getPendingCardRoot
}: SkeletonControllerOptions) {
  const layoutScope = path === '/' ? view : container
  let skeletonRoot: ReturnType<typeof createRoot> | undefined
  let skeletonSummary: ContentSummary | undefined
  let skeletonFolds: FoldState | undefined
  let loadingSummary: ContentSummary | undefined
  let savedLayout: CardLayout | undefined
  let shownLayout: CardLayout | undefined
  let lastMeasurement: string | undefined
  let saveTimer: number | undefined

  function cancelScheduledSave() {
    if (saveTimer === undefined) return
    clearTimeout(saveTimer)
    saveTimer = undefined
  }

  function clearSkeleton() {
    skeletonRoot?.unmount()
    skeletonRoot = undefined
    skeletonSummary = undefined
    shownLayout = undefined
    delete skeleton.dataset.measured
    skeleton.hidden = true
  }

  function matchingLayout() {
    return savedLayout &&
      matchesCardLayout(savedLayout, container, window.foldState?.get() ?? {})
      ? savedLayout
      : undefined
  }

  function saveLayout() {
    cancelScheduledSave()
    if (hasDisplayed() && savedLayout)
      releaseSettledCards(layoutScope, matchingLayout())
    if (
      path === '/login' ||
      !hasDisplayed() ||
      isPartialContent() ||
      container.dataset.contentState !== 'ready' ||
      container.hasAttribute('data-content-stale')
    )
      return
    const layout = measureCardLayout(container, layoutScope)
    if (
      !layout ||
      !matchesCardLayout(layout, container, window.foldState?.get() ?? {})
    )
      return
    const serialized = JSON.stringify(layout)
    if (serialized === lastMeasurement) return
    lastMeasurement = serialized
    void saveCachedLayout(path, layout).catch(() => {})
  }

  function updatePendingCard() {
    const placeholder = view.querySelector<HTMLElement>(
      '.content-card-placeholder[data-card-id]'
    )
    const id = placeholder?.dataset.cardId
    if (!id || !placeholder) return
    const pendingRoot = getPendingCardRoot(id)
    if (!pendingRoot) return
    const measured = matchingLayout()?.cards.find((card) => card.id === id)
    const open = measured?.open ?? window.foldState?.get()[id] ?? false
    const height = measured ? measured.height + 'px' : ''
    if (
      placeholder.dataset.open === String(open) &&
      placeholder.style.height === height
    )
      return
    pendingRoot.render(<SkeletonCard id={id} open={open} style={{ height }} />)
  }

  function updateSkeleton() {
    if (isPartialContent()) updatePendingCard()
    const summary = loadingSummary
    const folds = window.foldState
    const displayed = hasDisplayed()
    const measured =
      container.dataset.contentState === 'loading' &&
      feedback.hidden &&
      !displayed
        ? matchingLayout()
        : undefined
    if ((!summary && !measured) || displayed || path === '/login') {
      clearSkeleton()
      if (!displayed) container.setAttribute('data-awaiting-summary', '')
      return
    }
    const state = folds?.get()
    if (
      skeletonSummary === summary &&
      skeletonFolds === state &&
      shownLayout === measured &&
      skeletonRoot
    )
      return
    skeletonSummary = summary
    skeletonFolds = state
    shownLayout = measured
    skeleton.toggleAttribute('data-measured', !!measured)
    skeletonRoot ??= createRoot(skeleton)
    flushSync(() =>
      skeletonRoot?.render(
        measured ? (
          <MeasuredSkeleton layout={measured} />
        ) : (
          <ContentSkeleton
            page={path}
            summary={summary!}
            folds={state}
            now={new Date()}
          />
        )
      )
    )
    skeleton.hidden = !skeleton.querySelector('.content-card-placeholder')
    if (!skeleton.hidden) container.removeAttribute('data-awaiting-summary')
  }

  function reserveMeasuredCards() {
    const measured = matchingLayout()
    if (measured) reserveLoadingCards(layoutScope, measured)
  }

  // Резерв высоты снимаем в том же кадре, что и изменение разметки, а снимок раскладки сохраняем с задержкой
  function scheduleSaveLayout() {
    if (
      hasDisplayed() &&
      savedLayout &&
      layoutScope.querySelector('[data-reserved-height]')
    )
      releaseSettledCards(layoutScope, matchingLayout())
    if (saveTimer !== undefined) clearTimeout(saveTimer)
    saveTimer = window.setTimeout(() => {
      saveTimer = undefined
      saveLayout()
    }, 150)
  }

  function reset() {
    cancelScheduledSave()
    loadingSummary = undefined
    savedLayout = undefined
    lastMeasurement = undefined
    clearSkeleton()
  }

  function observeLayoutChanges(signal: AbortSignal) {
    const listeners = { signal }
    document.addEventListener(CHANGED_EVENT, updateSkeleton, listeners)
    const flushPendingSave = () => {
      if (saveTimer !== undefined) saveLayout()
    }
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden') flushPendingSave()
      },
      listeners
    )
    window.addEventListener('pagehide', flushPendingSave, listeners)
    const sizeObserver = new ResizeObserver(() => {
      if (!hasDisplayed()) updateSkeleton()
      else {
        if (isPartialContent()) updatePendingCard()
        scheduleSaveLayout()
      }
    })
    sizeObserver.observe(container)
    const layoutObserver = new MutationObserver(scheduleSaveLayout)
    layoutObserver.observe(container, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        'data-open',
        'data-view',
        'data-empty',
        'data-transient-layout',
        'open'
      ]
    })
    document.fonts.addEventListener(
      'loadingdone',
      scheduleSaveLayout,
      listeners
    )
    signal.addEventListener('abort', () => {
      cancelScheduledSave()
      sizeObserver.disconnect()
      layoutObserver.disconnect()
    })
  }

  return {
    matchingLayout,
    saveLayout,
    updateSkeleton,
    clearSkeleton,
    reserveMeasuredCards,
    reset,
    observeLayoutChanges,
    setSavedLayout: (layout: CardLayout) => {
      savedLayout = layout
    },
    setLoadingSummary: (summary: ContentSummary | undefined) => {
      loadingSummary = summary
    },
    clearLoadingSummary: () => {
      loadingSummary = undefined
    }
  }
}
