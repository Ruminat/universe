import emailForm from '../../../api/login/email.html?raw'
import settings from '../../../api/login/settings.html?raw'
import {
  mountEmailCode,
  mountSettings,
  notifySignedIn
} from '../../../api/login/account.js'
import {
  isGoogleLoginEnabled,
  logoutSession,
  privateFetch,
  startVerifiedSession,
  type PrivateSession
} from '../lib/private-api'

function fillAccount(host: HTMLElement, markup: string, signal: AbortSignal) {
  host.innerHTML = markup
  const status = document.createElement('p')
  status.id = 'status'
  status.setAttribute('role', 'status')
  host.append(status)
  signal.addEventListener('abort', () => host.replaceChildren(), { once: true })
}

export function showSettings(
  host: HTMLElement,
  account: PrivateSession,
  signal: AbortSignal,
  onBusyChange?: (busy: boolean) => void
) {
  fillAccount(host, settings, signal)
  const zone = document.createElement('div')
  zone.hidden = true
  host.querySelector('#session > header')?.after(zone)
  void import('./StudyTimeZoneSetting').then(
    ({ mountStudyTimeZoneSetting }) => {
      if (!signal.aborted && zone.isConnected)
        mountStudyTimeZoneSetting(zone, signal)
    }
  )
  mountSettings(
    host,
    account,
    privateFetch,
    async (action) => {
      document.body.toggleAttribute('data-logout-pending', true)
      try {
        await logoutSession(account, action)
      } finally {
        document.body.removeAttribute('data-logout-pending')
      }
    },
    signal,
    onBusyChange
  )
}

export function showAccount(
  host: HTMLElement,
  signal: AbortSignal,
  account?: PrivateSession,
  notice?: { email?: string }
) {
  document.body.dataset.surface = 'account'
  document.title = account ? 'Настройки · Universe' : 'Вход · Universe'
  host.hidden = false
  window.scrollTo({ top: 0, behavior: 'instant' })
  signal.addEventListener(
    'abort',
    () => {
      host.hidden = true
    },
    { once: true }
  )
  if (account) {
    showSettings(host, account, signal)
    const heading = host.querySelector('h1')!
    heading.tabIndex = -1
    heading.focus({ preventScroll: true })
  } else {
    fillAccount(host, emailForm, signal)
    mountEmailCode(
      host,
      (verified, otherTab) => {
        if (!otherTab) notifySignedIn(verified)
        startVerifiedSession(verified)
      },
      signal,
      notice,
      import.meta.env.DEV
        ? import.meta.env.PUBLIC_UNIVERSE_LOCAL_ADMIN_EMAIL
        : undefined,
      isGoogleLoginEnabled()
    )
  }
}
