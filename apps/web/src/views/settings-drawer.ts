import type { PrivateSession } from '../lib/private-api'
import { showSettings } from './account'

export function installSettingsDrawer() {
  const drawer = document.querySelector<HTMLDialogElement>('#settings-drawer')!
  const content = drawer.querySelector<HTMLElement>('.settings-content')!
  const closeButton = drawer.querySelector('button')!
  let account: PrivateSession | undefined
  let active: AbortController | undefined
  let opener: HTMLButtonElement | undefined
  let scrollY = 0

  function close(restoreFocus = false) {
    if (!active) return
    drawer.close()
    document.body.style.removeProperty('--settings-scrollbar-width')
    active.abort()
    active = undefined
    delete drawer.dataset.closing
    content.inert = false
    drawer.removeAttribute('closedby')
    closeButton.removeAttribute('aria-disabled')
    opener?.setAttribute('aria-expanded', 'false')
    if (restoreFocus) {
      opener?.focus({ preventScroll: true })
      window.scrollTo({ top: scrollY, behavior: 'instant' })
    }
    opener = undefined
  }

  async function dismiss() {
    if (
      !active ||
      drawer.hasAttribute('data-closing') ||
      closeButton.getAttribute('aria-disabled') === 'true'
    )
      return
    const opening = active
    drawer.dataset.closing = ''
    content.inert = true
    await Promise.all(
      drawer
        .getAnimations()
        .map((animation) => animation.finished.catch(() => {}))
    )
    if (active === opening) close(true)
  }

  for (const button of document.querySelectorAll<HTMLButtonElement>(
    '[data-settings-open]'
  )) {
    button.addEventListener('click', () => {
      if (
        !account ||
        drawer.open ||
        document.body.dataset.surface !== 'section'
      )
        return
      opener = button
      scrollY = window.scrollY
      const scrollbar = window.innerWidth - document.documentElement.clientWidth
      document.body.style.setProperty(
        '--settings-scrollbar-width',
        `${scrollbar}px`
      )
      active = new AbortController()
      drawer.showModal()
      button.setAttribute('aria-expanded', 'true')
      showSettings(content, account, active.signal, (busy) => {
        closeButton.setAttribute('aria-disabled', String(busy))
        // Repeated system close requests can dispatch a non-cancelable cancel event.
        if (busy) drawer.setAttribute('closedby', 'none')
        else drawer.removeAttribute('closedby')
      })
      content.scrollTop = 0
    })
  }
  closeButton.addEventListener('click', () => void dismiss())
  drawer.addEventListener('cancel', (event) => {
    event.preventDefault()
    void dismiss()
  })
  drawer.addEventListener('click', (event) => {
    if (event.target !== drawer) return
    const { top, bottom, left, right } = drawer.getBoundingClientRect()
    if (
      event.clientX < left ||
      event.clientX > right ||
      event.clientY < top ||
      event.clientY > bottom
    )
      void dismiss()
  })
  document.addEventListener('keydown', (event) => {
    if (!drawer.open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      void dismiss()
      return
    }
    if (event.key !== 'Tab') return
    const actions = Array.from(
      drawer.querySelectorAll<HTMLElement>(
        'button:enabled, a[href], input:enabled'
      )
    ).filter((element) => element.getClientRects().length)
    const focused = document.activeElement
    // Revoking a connection can leave focus on a heading after the last action.
    const direction = event.shiftKey
      ? Node.DOCUMENT_POSITION_PRECEDING
      : Node.DOCUMENT_POSITION_FOLLOWING
    if (
      focused &&
      actions.some(
        (action) => focused.compareDocumentPosition(action) & direction
      )
    )
      return
    event.preventDefault()
    const target = event.shiftKey ? actions.at(-1) : closeButton
    target?.focus()
  })
  drawer.addEventListener('focusout', () =>
    // Wait for the browser to finish moving focus after a click.
    requestAnimationFrame(() => {
      if (drawer.open && !drawer.contains(document.activeElement))
        closeButton.focus({ preventScroll: true })
    })
  )
  window.addEventListener('pagehide', () => close())
  return {
    close,
    setAccount(verified?: PrivateSession) {
      if (account !== verified) close()
      account = verified
    }
  }
}
