import { useLayoutEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  CONTENT_SUMMARY_CHANGED,
  clearSessionContent,
  currentContentSummary,
  forgetCachedContentSummary,
  invalidateContentSummary,
  type ContentSummary
} from '../lib/content-cache'
import {
  PrivateAPIError,
  SESSION_ENDED,
  privateSession,
  type PrivateSession
} from '../lib/private-api'
import { navigateToSection, setSectionHeading } from '../lib/section-navigation'
import { findSpacePageSummary, homeSpacePage } from '../lib/space-navigation'
import { showAccount } from './account'
import { createPrivateVaultHost } from './private-vault-host'
import type { installSettingsDrawer } from './settings-drawer'
import type { SpacePageData } from './SpacePage'

const importSpacePage = () => import('./SpacePage')
let spacePageModule: ReturnType<typeof importSpacePage> | undefined
function loadSpacePageModule() {
  return (spacePageModule ??= importSpacePage())
}

type SettingsDrawer = ReturnType<typeof installSettingsDrawer>

function CommittedContent({
  onCommit,
  children
}: {
  onCommit: () => void
  children: ReactNode
}) {
  useLayoutEffect(() => {
    onCommit()
  })
  return <>{children}</>
}

export function mountSpacePage(
  container: HTMLElement,
  pageId: string,
  settingsDrawer: SettingsDrawer,
  focusHeading: boolean,
  restoreScroll?: number
) {
  const skeleton = container.querySelector<HTMLElement>(
    '[data-content-skeleton]'
  )!
  const feedback = container.querySelector<HTMLElement>(
    '[data-content-feedback]'
  )!
  const illustration = container.querySelector<HTMLImageElement>(
    '[data-content-illustration]'
  )!
  const titleEl = container.querySelector<HTMLElement>(
    '[data-content-heading]'
  )!
  const textEl = container.querySelector<HTMLElement>('[data-content-detail]')!
  const retry = container.querySelector<HTMLButtonElement>(
    '[data-content-retry]'
  )!
  const settingsButton = container.querySelector<HTMLButtonElement>(
    '[data-content-settings]'
  )!
  const view = container.querySelector<HTMLElement>('[data-content-view]')!
  const announcement = container.querySelector<HTMLElement>(
    '[data-content-announcement]'
  )!
  const accountHost = document.querySelector<HTMLElement>(
    '[data-account-view]'
  )!
  const sessionPending = document.querySelector<HTMLElement>(
    '[data-session-pending]'
  )!

  container.removeAttribute('data-awaiting-summary')
  container.removeAttribute('data-content-stale')
  container.dataset.hasContent = 'false'
  skeleton.hidden = true
  feedback.hidden = true
  illustration.hidden = true
  retry.hidden = true
  settingsButton.hidden = true
  view.hidden = false
  view.replaceChildren()
  const host = document.createElement('div')
  view.append(host)
  const root = createRoot(host)
  const vault = createPrivateVaultHost(container)

  const lifetime = new AbortController()
  let activeLoad: AbortController | undefined
  let accountView: AbortController | undefined
  let loadedVersion: string | undefined
  let loadedPage: SpacePageData | undefined
  let loadedHasPrivateCards: boolean | undefined
  let showingLogin = false

  function pageVersion(page: { revision: number; updatedAt?: number }) {
    return `${page.revision}:${page.updatedAt ?? 0}`
  }

  function renderPage(
    SpacePage: Awaited<ReturnType<typeof loadSpacePageModule>>['default'],
    page: SpacePageData,
    summary: ContentSummary | undefined
  ) {
    const pendingScroll = restoreScroll
    restoreScroll = undefined
    root.render(
      <CommittedContent
        onCommit={() => {
          document.dispatchEvent(new Event('universe:content-ready'))
          if (pendingScroll !== undefined)
            window.scrollTo({ top: pendingScroll, behavior: 'instant' })
        }}
      >
        <SpacePage page={page} summary={summary} />
      </CommittedContent>
    )
  }

  function revealSectionSurface() {
    if (document.body.dataset.surface !== 'section')
      document.body.dataset.surface = 'section'
    sessionPending.hidden = true
  }

  function focusSectionHeading() {
    if (!focusHeading) return
    focusHeading = false
    const heading = document.querySelector<HTMLElement>('h1.brand')
    if (!heading) return
    heading.tabIndex = -1
    heading.focus({ preventScroll: true })
    if (!location.hash.startsWith('#find='))
      window.scrollTo({ top: 0, behavior: 'instant' })
  }

  function conceal() {
    activeLoad?.abort()
    activeLoad = undefined
    loadedVersion = undefined
    loadedPage = undefined
    loadedHasPrivateCards = undefined
    root.render(null)
    vault.reset()
    container.dataset.hasContent = 'false'
    settingsDrawer.setAccount(undefined)
    document.dispatchEvent(new Event('universe:conceal'))
  }

  function openLogin(notice?: PrivateSession) {
    if (showingLogin && !notice) return
    showingLogin = true
    conceal()
    clearSessionContent()
    accountView?.abort()
    accountView = new AbortController()
    container.dataset.contentState = 'login'
    document.body.dataset.surface = 'account'
    sessionPending.hidden = true
    showAccount(accountHost, accountView.signal, undefined, notice)
  }

  function showAccessDenied() {
    showingLogin = false
    conceal()
    clearSessionContent()
    void forgetCachedContentSummary()
    revealSectionSurface()
    container.dataset.contentState = 'login'
    view.setAttribute('aria-busy', 'false')
    illustration.hidden = true
    titleEl.textContent = 'Нет доступа к разделу'
    textEl.textContent = 'Проверьте, что вы вошли в нужный аккаунт.'
    retry.hidden = true
    settingsButton.hidden = false
    feedback.hidden = false
    announcement.textContent =
      'Нет доступа к разделу. Проверьте, что вы вошли в нужный аккаунт.'
  }

  async function renderNotFound() {
    loadedVersion = undefined
    loadedPage = undefined
    loadedHasPrivateCards = undefined
    vault.reset()
    revealSectionSurface()
    setSectionHeading('Страница не найдена')
    const { SpacePageNotFound } = await loadSpacePageModule()
    if (lifetime.signal.aborted) return
    root.render(<SpacePageNotFound />)
    container.dataset.contentState = 'ready'
    container.dataset.hasContent = 'true'
    view.setAttribute('aria-busy', 'false')
    announcement.textContent = ''
    focusSectionHeading()
  }

  async function load(force = false) {
    activeLoad?.abort()
    const controller = new AbortController()
    activeLoad = controller
    const signal = AbortSignal.any([lifetime.signal, controller.signal])
    showingLogin = false
    feedback.hidden = true
    illustration.hidden = true
    retry.hidden = true
    settingsButton.hidden = true
    if (document.body.dataset.surface === 'pending')
      sessionPending.hidden = false
    container.dataset.contentState = 'loading'
    view.setAttribute('aria-busy', 'true')
    try {
      const account = await privateSession()
      signal.throwIfAborted()
      settingsDrawer.setAccount(account)
      revealSectionSurface()
      const summary = await currentContentSummary(signal).catch((error) => {
        if (
          error instanceof PrivateAPIError &&
          (error.status === 401 || error.status === 403)
        )
          throw error
        return undefined
      })
      signal.throwIfAborted()
      if (homeSpacePage(summary)?.id === pageId) {
        const target = new URL(
          `/${location.search}${location.hash}`,
          location.origin
        )
        if (!navigateToSection(target, { replace: true }))
          location.replace(target.href)
        return
      }
      const meta = findSpacePageSummary(summary, pageId)
      if (!force && summary && !meta) {
        await renderNotFound()
        return
      }
      if (!force && meta && loadedVersion === pageVersion(meta)) {
        setSectionHeading(meta.title)
        container.dataset.contentState = 'ready'
        view.setAttribute('aria-busy', 'false')
        focusSectionHeading()
        return
      }
      const { default: SpacePage, loadSpacePage } = await loadSpacePageModule()
      signal.throwIfAborted()
      const page = await loadSpacePage(pageId, signal)
      signal.throwIfAborted()
      if (!page) {
        await renderNotFound()
        return
      }
      loadedVersion = pageVersion(page)
      loadedPage = page
      loadedHasPrivateCards = Boolean(summary?.hasPrivateCards)
      setSectionHeading(page.title)
      const pages = summary?.navigation?.pages
      vault.setPageScope({
        pageId: page.id,
        isHome: pages?.[0]?.id === page.id,
        ...(pages ? { existingPageIds: pages.map((p) => p.id) } : {})
      })
      vault.startLoad(loadedHasPrivateCards)
      renderPage(SpacePage, page, summary)
      vault.reveal()
      container.dataset.contentState = 'ready'
      container.dataset.hasContent = 'true'
      view.setAttribute('aria-busy', 'false')
      announcement.textContent = ''
      focusSectionHeading()
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof PrivateAPIError) {
        if (error.status === 401) {
          openLogin()
          return
        }
        if (error.status === 403) {
          showAccessDenied()
          return
        }
      }
      revealSectionSurface()
      container.dataset.contentState = 'error'
      view.setAttribute('aria-busy', 'false')
      illustration.hidden = container.dataset.hasContent === 'true'
      settingsButton.hidden = true
      titleEl.textContent = 'Не удалось открыть страницу'
      textEl.textContent = 'Попробуйте загрузить её ещё раз.'
      retry.hidden = false
      feedback.hidden = false
    }
  }

  const onSummary = (event: Event) => {
    const summary = (event as CustomEvent<ContentSummary | null>).detail
    if (!summary) return
    if (homeSpacePage(summary)?.id === pageId) {
      const target = new URL(
        `/${location.search}${location.hash}`,
        location.origin
      )
      if (!navigateToSection(target, { replace: true }))
        location.replace(target.href)
      return
    }
    const pages = summary.navigation?.pages
    vault.setPageScope({
      pageId,
      isHome: pages?.[0]?.id === pageId,
      ...(pages ? { existingPageIds: pages.map((p) => p.id) } : {})
    })
    const meta = findSpacePageSummary(summary, pageId)
    if (!meta) {
      if (loadedVersion !== undefined) void renderNotFound()
      return
    }
    const nextHasPrivateCards = Boolean(summary.hasPrivateCards)
    if (pageVersion(meta) !== loadedVersion) {
      void load(true)
      return
    }
    const page = loadedPage
    if (page) {
      void loadSpacePageModule().then(({ default: SpacePage }) => {
        if (lifetime.signal.aborted || loadedPage !== page) return
        renderPage(SpacePage, page, summary)
      })
    }
    if (
      loadedHasPrivateCards !== undefined &&
      nextHasPrivateCards !== loadedHasPrivateCards
    ) {
      loadedHasPrivateCards = nextHasPrivateCards
      vault.startLoad(nextHasPrivateCards)
      vault.reveal()
    }
  }
  const onRetry = () => {
    invalidateContentSummary()
    void load(true)
  }
  const onOnline = () => {
    if (showingLogin) return
    invalidateContentSummary()
    void load(false)
  }
  const onVisibilityChange = () => {
    if (
      document.visibilityState === 'visible' &&
      navigator.onLine &&
      !showingLogin
    ) {
      invalidateContentSummary()
      void load(false)
    }
  }
  const onPageHide = (event: PageTransitionEvent) => {
    if (event.persisted) {
      conceal()
      clearSessionContent()
      if (container.dataset.contentState !== 'login') {
        document.body.dataset.surface = 'pending'
        sessionPending.hidden = false
      }
    }
  }
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) {
      invalidateContentSummary()
      void load(true)
    }
  }
  const onSessionEnded = (event: Event) => {
    openLogin((event as CustomEvent<PrivateSession | undefined>).detail)
  }

  const onSpaceImported = () => {
    void load(true)
  }

  const listeners = { signal: lifetime.signal }
  document.addEventListener(CONTENT_SUMMARY_CHANGED, onSummary, listeners)
  document.addEventListener(
    'universe:space-imported',
    onSpaceImported,
    listeners
  )
  document.addEventListener(SESSION_ENDED, onSessionEnded, listeners)
  document.addEventListener('visibilitychange', onVisibilityChange, listeners)
  retry.addEventListener('click', onRetry, listeners)
  window.addEventListener('online', onOnline, listeners)
  window.addEventListener('pagehide', onPageHide, listeners)
  window.addEventListener('pageshow', onPageShow, listeners)

  void load(true)

  return () => {
    settingsDrawer.close()
    activeLoad?.abort()
    accountView?.abort()
    lifetime.abort()
    if (document.body.dataset.surface === 'account') {
      document.body.dataset.surface = 'pending'
      sessionPending.hidden = false
    }
    root.unmount()
    host.remove()
    vault.syncSummaryBeforeUnmount()
    vault.remove()
  }
}
