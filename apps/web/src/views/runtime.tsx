import { Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { loginDestination } from '../../../api/login/account.js'
import { clearCardAppearanceCache } from '../lib/card-appearance'
import { lastConfirmedContentSummary, type Page } from '../lib/content-cache'
import { SESSION_ENDED, SESSION_STARTED } from '../lib/private-api'
import {
  currentSectionPath,
  installSectionNavigation
} from '../lib/section-navigation'
import { parseSpacePageId } from '../lib/space-navigation'
import { clearToasts } from '../lib/toast'
import { isPage, pageContentVersion, type ContentView } from './page-views'
import { mountSectionPage } from './section-page-mount'
import { installSettingsDrawer } from './settings-drawer'
import { finishSpaceImportApplied } from './space-import-applied'
import { mountSpacePage } from './space-page-mount'

const SpaceImportDialog = lazy(() =>
  import('../components/SpaceImportDialog').then((mod) => ({
    default: mod.SpaceImportDialog
  }))
)

export { pageContentVersion }
export { indexView } from './space-page-indexer'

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
          onApplied={(result, plan) => {
            close()
            if (epoch !== sessionEpoch) return
            void finishSpaceImportApplied({
              result,
              plan,
              previous: summary,
              isCurrentSession: () => epoch === sessionEpoch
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
