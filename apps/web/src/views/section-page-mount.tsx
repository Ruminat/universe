import {
  CONTENT_SUMMARY_CHANGED,
  cachedContentSummary,
  clearSessionContent,
  currentContentSummary,
  forgetCachedContentSummary,
  hasContentSummary,
  invalidateContentSummary,
  lastConfirmedContentSummary,
  readCachedLayout,
  type ContentSummary,
  type Page
} from '../lib/content-cache'
import { hasPendingReviews, reviewScope } from '../lib/flashcard-storage'
import {
  SESSION_ENDED,
  optionalCacheOperation,
  privateSession,
  requestPrivate,
  type PrivateSession
} from '../lib/private-api'
import { navigateToSection, setSectionHeading } from '../lib/section-navigation'
import { buildSpaceNavigation } from '../lib/space-navigation'
import { showAccount } from './account'
import { isCardLayout } from './card-layout'
import { createCardDeck } from './card-renderer'
import {
  applyContentFeedback,
  describeContentFeedback,
  queryContentElements
} from './content-feedback'
import { hasCompactHeaders } from './content-layout'
import { createContentLoader, type ContentState } from './content-loading'
import { createSkeletonController } from './content-skeleton-controller'
import {
  generalAttemptTimeout,
  generalSummaryTimeout
} from './general-page-view'
import {
  loadPageModule,
  pageContentVersion,
  type ContentView
} from './page-views'
import { createPrivateVaultHost } from './private-vault-host'
import type { installSettingsDrawer } from './settings-drawer'
import SpaceOverview, { OnboardingCard } from './SpaceOverview'

export function mountSectionPage(
  path: Page | '/login',
  container: HTMLElement,
  views: Map<Page, ContentView>,
  settingsDrawer: ReturnType<typeof installSettingsDrawer>,
  focusHeading: boolean,
  restoreScroll?: number
) {
  const lifetime = new AbortController()
  const listeners = { signal: lifetime.signal }
  const elements = queryContentElements(container)
  const { dataset } = container

  let accountView: AbortController | undefined
  let signInNotice: PrivateSession | undefined
  let readingVersion: string | undefined
  let recoveryTimer: number | undefined
  let recoveryDelay = 15_000

  function openAccount(account?: PrivateSession) {
    settingsDrawer.setAccount(undefined)
    accountView?.abort()
    accountView = new AbortController()
    showAccount(elements.accountHost, accountView.signal, account, signInNotice)
    signInNotice = undefined
  }

  container.removeAttribute('data-content-stale')
  container.toggleAttribute('data-awaiting-summary', true)
  container.toggleAttribute(
    'data-compact-headers',
    path !== '/login' && hasCompactHeaders(path)
  )

  const vault = path === '/' ? createPrivateVaultHost(container) : undefined
  vault?.setPageScope({ isHome: true })

  const deck = createCardDeck(container, elements.view, {
    onClearedSkeleton: () => skeletons.clearSkeleton(),
    onAfterRender: () => skeletons.reserveMeasuredCards()
  })
  const skeletons = createSkeletonController({
    path,
    container,
    view: elements.view,
    skeleton: elements.skeleton,
    feedback: elements.feedback,
    hasDisplayed: deck.hasDisplayed,
    isPartialContent: deck.isPartial,
    getPendingCardRoot: deck.getPendingCardRoot
  })

  function clearCachedViews() {
    views.clear()
  }

  function show(state: ContentState) {
    window.clearTimeout(recoveryTimer)
    if (state.kind === 'ready') recoveryDelay = 15_000
    if (
      path === '/' &&
      state.kind === 'error' &&
      ['server', 'timeout', 'network', 'rate-limit'].includes(state.failure)
    ) {
      recoveryTimer = window.setTimeout(() => {
        if (document.visibilityState === 'visible' && navigator.onLine)
          refreshFromServer()
      }, recoveryDelay)
      recoveryDelay = Math.min(recoveryDelay * 2, 60_000)
    }

    const hasContent = deck.hasDisplayed()
    const actedInside = elements.feedback.contains(document.activeElement)
    const wasBusy = elements.view.getAttribute('aria-busy') === 'true'
    const feedbackInfo = describeContentFeedback(state, {
      hasContent,
      partialContent: deck.isPartial(),
      actedInside,
      wasBusy
    })

    dataset.contentState = state.kind
    dataset.hasContent = String(hasContent)
    elements.view.setAttribute(
      'aria-busy',
      String(feedbackInfo.busy && !hasContent)
    )
    if (restoreScroll !== undefined && hasContent) {
      const top = restoreScroll
      restoreScroll = undefined
      requestAnimationFrame(() => {
        if (!lifetime.signal.aborted)
          window.scrollTo({ top, behavior: 'instant' })
      })
    }

    if (state.kind === 'login') {
      clearCachedViews()
      clearSessionContent()
      if (state.reason === 'session') {
        openAccount()
      } else {
        void forgetCachedContentSummary()
        document.body.dataset.surface = 'section'
      }
    }

    if (state.kind !== 'loading' || state.retry || hasContent)
      skeletons.clearLoadingSummary()
    skeletons.updateSkeleton()
    applyContentFeedback(elements, state, feedbackInfo, hasContent, actedInside)
    if (hasContent || feedbackInfo.title) vault?.reveal()
    if (state.kind === 'ready') skeletons.saveLayout()
  }

  function conceal() {
    accountView?.abort()
    accountView = undefined
    skeletons.reset()
    deck.clear()
    vault?.reset()
    document.dispatchEvent(new Event('universe:conceal'))
  }

  const loader = createContentLoader(
    async (signal) => {
      readingVersion = undefined
      const account = await privateSession()
      signal.throwIfAborted()
      if (path === '/login') {
        if (!accountView) openAccount(account)
        return
      }
      settingsDrawer.setAccount(account)
      const scope = reviewScope()
      if (path !== '/flashcards/' && scope && hasPendingReviews(scope))
        void import('../lib/flashcard-reviews')
          .then(({ flashcardReviews }) => {
            if (reviewScope() === scope) flashcardReviews().start()
          })
          .catch(() => {})
      if (document.body.dataset.surface !== 'section') {
        document.body.dataset.surface = 'section'
        document.title = document.querySelector('h1.brand')!.textContent!
      }
      if (focusHeading) {
        focusHeading = false
        const heading = document.querySelector<HTMLElement>('h1.brand')!
        heading.tabIndex = -1
        heading.focus({ preventScroll: true })
        window.scrollTo({ top: 0, behavior: 'instant' })
      }
      if (path === '/flashcards/') {
        if (!hasContentSummary())
          void currentContentSummary(
            AbortSignal.any([lifetime.signal, AbortSignal.timeout(15_000)])
          ).catch(() => {})
        if (deck.hasDisplayed()) return
        const { default: Flashcards, readFlashcardStudy } =
          await loadPageModule[path]()
        const data = await readFlashcardStudy(signal)
        signal.throwIfAborted()
        deck.render({
          data,
          element: <Flashcards initial={data} />,
          version: undefined
        })
        return
      }

      let restored: Promise<void> | undefined
      if (!deck.hasDisplayed()) {
        const cached = Promise.all([
          readCachedLayout(path),
          window.foldState?.loadLocal()
        ]).then(([layout]) => layout)
        restored = optionalCacheOperation(cached)
          .then((layout) => {
            if (signal.aborted || deck.hasDisplayed() || !isCardLayout(layout))
              return
            skeletons.setSavedLayout(layout)
            skeletons.updateSkeleton()
          })
          .catch(() => {})
      }

      if (vault && !vault.isStarted()) {
        const known = lastConfirmedContentSummary()
        if (known?.hasPrivateCards) vault.startLoad(true, restored)
        else if (!known) {
          void optionalCacheOperation(cachedContentSummary()).then((cached) => {
            if (
              !signal.aborted &&
              !vault.isStarted() &&
              cached?.hasPrivateCards
            )
              vault.startLoad(true, restored)
          })
        }
      }

      const summary = await currentContentSummary(
        AbortSignal.any([signal, AbortSignal.timeout(generalSummaryTimeout)])
      )
      signal.throwIfAborted()

      const pages = summary?.navigation?.pages
      const firstDynamicPage = pages?.[0]
      vault?.setPageScope({
        ...(firstDynamicPage ? { pageId: firstDynamicPage.id } : {}),
        isHome: true,
        ...(pages ? { existingPageIds: pages.map((p) => p.id) } : {})
      })

      if (summary?.hasPrivateCards) vault?.startLoad(true, restored)
      else vault?.startLoad(false)

      const version = pageContentVersion(path, summary)
      readingVersion = version
      if (version !== undefined && deck.displayedVersion() === version) return

      const nav = buildSpaceNavigation(summary, '/')

      async function createFlashcardsPage() {
        const response = await requestPrivate('/api/v1/flashcards/page', {
          method: 'POST',
          signal: AbortSignal.any([
            lifetime.signal,
            AbortSignal.timeout(10_000)
          ])
        })
        await response.json().catch(() => undefined)
        invalidateContentSummary()
        await currentContentSummary(
          AbortSignal.any([lifetime.signal, AbortSignal.timeout(5_000)])
        ).catch(() => undefined)
        if (lifetime.signal.aborted) return
        const target = new URL('/flashcards/', location.origin)
        if (!navigateToSection(target)) location.assign(target.href)
      }

      let element = (
        <SpaceOverview
          hasFlashcards={Boolean(summary?.hasFlashcards)}
          onCreateFlashcards={createFlashcardsPage}
        />
      )

      let homeMeta:
        | {
            id: string
            title: string
            description: string
            revision: number
            updatedAt: number
          }
        | undefined

      if (firstDynamicPage) {
        const { default: SpacePage, loadSpacePage } =
          await import('./SpacePage')
        const page = await loadSpacePage(firstDynamicPage.id, signal)
        signal.throwIfAborted()
        if (page) {
          homeMeta = {
            id: page.id,
            title: page.title,
            description: page.description ?? '',
            revision: page.revision,
            updatedAt: page.updatedAt ?? 0
          }
          setSectionHeading(page.title)
          element = (
            <>
              <SpacePage page={page} summary={summary} />
              <OnboardingCard
                hasFlashcards={Boolean(summary?.hasFlashcards)}
                onCreateFlashcards={createFlashcardsPage}
              />
            </>
          )
        }
      } else {
        setSectionHeading('Universe')
      }

      const view: ContentView = {
        data: {
          nav,
          home: homeMeta ?? null,
          hasFlashcards: Boolean(summary?.hasFlashcards)
        },
        element,
        version
      }
      deck.render(view)
      deck.setPartial(false)
    },
    conceal,
    show,
    hasContentSummary,
    path === '/' ? generalAttemptTimeout : undefined
  )

  const refreshFromServer = () => {
    if (dataset.contentState === 'loading') {
      invalidateContentSummary()
      loader.replaceSnapshot()
    } else loader.refresh(false, invalidateContentSummary)
  }

  document.addEventListener(
    CONTENT_SUMMARY_CHANGED,
    (event) => {
      const summary = (event as CustomEvent<ContentSummary | null>).detail
      if (!summary) return
      const version = pageContentVersion(path, summary)
      if (deck.hasDisplayed() && version !== deck.displayedVersion()) {
        container.setAttribute('data-content-stale', '')
        if (path === '/') loader.refresh()
      }
      if (readingVersion !== undefined && version !== readingVersion)
        loader.replaceSnapshot()
    },
    listeners
  )

  document.addEventListener(
    'universe:space-imported',
    () => {
      loader.refresh(false)
    },
    listeners
  )

  skeletons.observeLayoutChanges(lifetime.signal)

  elements.retry.addEventListener(
    'click',
    () => {
      loader.refresh(true, invalidateContentSummary)
    },
    listeners
  )
  document.addEventListener(
    SESSION_ENDED,
    (event) => {
      signInNotice = (event as CustomEvent<PrivateSession | undefined>).detail
      loader.login('session')
    },
    listeners
  )
  window.addEventListener(
    'pagehide',
    (event) => {
      if (event.persisted) {
        clearCachedViews()
        clearSessionContent()
        loader.pause()
        if (dataset.contentState !== 'login')
          document.body.dataset.surface = 'pending'
      }
    },
    listeners
  )
  window.addEventListener(
    'pageshow',
    (event) => {
      if (event.persisted) refreshFromServer()
    },
    listeners
  )
  window.addEventListener('offline', loader.connectionLost, listeners)
  window.addEventListener('online', refreshFromServer, listeners)
  document.addEventListener(
    'visibilitychange',
    () => {
      if (
        document.visibilityState === 'visible' &&
        (dataset.contentState === 'error' || dataset.contentState === 'offline')
      )
        refreshFromServer()
    },
    listeners
  )

  loader.refresh()
  return () => {
    settingsDrawer.close()
    lifetime.abort()
    accountView?.abort()
    if (document.body.dataset.surface === 'account')
      document.body.dataset.surface = 'pending'
    vault?.syncSummaryBeforeUnmount()
    loader.pause()
    window.clearTimeout(recoveryTimer)
    vault?.remove()
  }
}
