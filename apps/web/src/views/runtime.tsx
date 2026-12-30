import { Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { loginDestination } from '../../../api/login/account.js'
import { clearCardAppearanceCache } from '../lib/card-appearance'
import {
  currentContentSummary,
  invalidateContentSummary,
  lastConfirmedContentSummary,
  type ContentSummary,
  type Page
} from '../lib/content-cache'
import { SESSION_ENDED, SESSION_STARTED } from '../lib/private-api'
import { norm } from '../lib/search'
import {
  currentSectionPath,
  installSectionNavigation
} from '../lib/section-navigation'
import { homeSpacePage, parseSpacePageId } from '../lib/space-navigation'
import { clearToasts, showToast } from '../lib/toast'
import { renderView } from './card-renderer'
import { isPage, pageContentVersion, type ContentView } from './page-views'
import { mountSectionPage } from './section-page-mount'
import { installSettingsDrawer } from './settings-drawer'
import { mountSpacePage } from './space-page-mount'

const SpaceImportDialog = lazy(() =>
  import('../components/SpaceImportDialog').then((mod) => ({
    default: mod.SpaceImportDialog
  }))
)

export { pageContentVersion }

function installAiSetupTrigger() {
  const trigger = document.querySelector<HTMLButtonElement>(
    '[data-ai-setup-open]'
  )
  if (!trigger) return
  let host: HTMLDivElement | undefined
  let root: ReturnType<typeof createRoot> | undefined
  let sessionEpoch = 0

  function close() {
    root?.unmount()
    root = undefined
    host?.remove()
    host = undefined
  }

  function openDialog() {
    if (host) return
    const epoch = sessionEpoch
    const summary = lastConfirmedContentSummary()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    root.render(
      <Suspense fallback={null}>
        <SpaceImportDialog
          navigation={summary?.navigation}
          onClose={close}
          onApplied={() => {
            close()
            if (epoch !== sessionEpoch) return
            showToast('Страницы обновлены')
            invalidateContentSummary()
            void currentContentSummary(AbortSignal.timeout(8_000))
              .catch(() => undefined)
              .then(() => {
                if (epoch !== sessionEpoch) return
                document.dispatchEvent(new Event('universe:space-imported'))
              })
          }}
        />
      </Suspense>
    )
  }

  trigger.addEventListener('click', openDialog)
  document.addEventListener('universe:open-ai-setup', openDialog)
  document.addEventListener(SESSION_ENDED, () => {
    sessionEpoch++
    close()
  })
  document.addEventListener('universe:conceal', close)
}

function extractBodyText(root: Element | null) {
  if (!root) return ''
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const parts: string[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    parts.push(node.textContent ?? '')
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

export async function indexView(
  path: string,
  label: string,
  summary: ContentSummary | undefined,
  signal: AbortSignal
) {
  const spacePageId =
    path === '/' ? homeSpacePage(summary)?.id : parseSpacePageId(path)
  if (!spacePageId) return []
  const { default: SpacePage, loadSpacePage } = await import('./SpacePage')
  const page = await loadSpacePage(spacePageId, signal)
  if (!page) return []
  const container = document.createElement('main')
  const root = createRoot(container)
  try {
    renderView(root, <SpacePage page={page} />)
    const title = page.title || label
    const description = page.description?.trim() ?? ''
    const text = extractBodyText(container.querySelector('.space-page'))
    const sectionTitle = page.sectionId
      ? summary?.navigation?.sections.find((s) => s.id === page.sectionId)
          ?.title
      : undefined
    const pageLabel = sectionTitle || title
    return [
      {
        href: path,
        page: pageLabel,
        path: [],
        title,
        summary: description,
        text,
        item: false,
        hay: norm(`${pageLabel} ${title} ${description} ${text}`)
      }
    ]
  } finally {
    root.unmount()
  }
}

export function mountContent() {
  const container = document.querySelector<HTMLElement>(
    '[data-universe-content]'
  )
  if (!container) return
  const settingsDrawer = installSettingsDrawer()
  installAiSetupTrigger()
  const views = new Map<Page, ContentView>()
  let dispose: (() => void) | undefined
  function open(path: string, focusHeading = false, restoreScroll?: number) {
    if (!container) return
    const spacePageId = parseSpacePageId(path)
    if (spacePageId) {
      dispose?.()
      dispose = mountSpacePage(
        container,
        spacePageId,
        settingsDrawer,
        focusHeading,
        restoreScroll
      )
      return
    }
    if (!isPage(path) && path !== '/login') return
    dispose?.()
    dispose = mountSectionPage(
      path,
      container,
      views,
      settingsDrawer,
      focusHeading,
      restoreScroll
    )
  }
  open(currentSectionPath())
  const syncNavigation = installSectionNavigation(open)
  document.addEventListener(SESSION_ENDED, () => {
    clearToasts()
    clearCardAppearanceCache()
    views.clear()
  })
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) views.clear()
  })
  document.addEventListener(SESSION_STARTED, () => {
    if (location.pathname === '/login') {
      history.replaceState(
        null,
        '',
        loginDestination(location.hash, location.origin)
      )
      syncNavigation()
    } else open(currentSectionPath(), true)
  })
}
