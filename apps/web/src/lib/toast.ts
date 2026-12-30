export type ToastTone = 'info' | 'error'

export interface ToastOptions {
  tone?: ToastTone
  duration?: number
  sticky?: boolean
}

export interface ToastHandle {
  dismiss: () => void
}

interface ActiveToast {
  id: number
  text: string
  tone: ToastTone
  element: HTMLDivElement
  timer: number | undefined
  duration: number
  remaining: number
  startedAt: number
  dismiss: () => void
}

const DEFAULT_INFO_MS = 4000
const DEFAULT_ERROR_MS = 5500
const MAX_TOASTS = 4
const REMOVE_DELAY_MS = 220

const CLOSE_ICON_PATH =
  'M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z'

let host: HTMLDivElement | null = null
let nextId = 1
const active: ActiveToast[] = []

function ensureHost(): HTMLDivElement | null {
  if (typeof document === 'undefined' || !document.body) return null
  if (host && host.isConnected) return host
  const element = document.createElement('div')
  element.className = 'toast-host'
  element.setAttribute('popover', 'manual')
  element.setAttribute('role', 'region')
  element.setAttribute('aria-label', 'Уведомления')
  element.setAttribute('aria-live', 'polite')
  element.setAttribute('aria-atomic', 'false')
  document.body.append(element)
  host = element
  return host
}

function syncPopover(container: HTMLDivElement, visible: boolean) {
  if (typeof container.showPopover !== 'function') return
  try {
    if (visible) {
      if (container.matches(':popover-open')) container.hidePopover()
      container.showPopover()
    } else if (container.matches(':popover-open')) {
      container.hidePopover()
    }
  } catch {
    // Fallback to fixed positioning when Popover API is unavailable or blocked.
  }
}

function createCloseButton(onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'toast-close'
  button.setAttribute('aria-label', 'Закрыть уведомление')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 256 256')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', CLOSE_ICON_PATH)
  path.setAttribute('fill', 'currentColor')
  svg.append(path)
  button.append(svg)
  button.addEventListener('click', onClick)
  return button
}

function scheduleDismiss(entry: ActiveToast, delay: number) {
  window.clearTimeout(entry.timer)
  if (delay <= 0) return
  entry.remaining = delay
  entry.startedAt = Date.now()
  entry.timer = window.setTimeout(() => entry.dismiss(), delay)
}

function pauseDismiss(entry: ActiveToast) {
  if (entry.duration <= 0 || entry.timer === undefined) return
  window.clearTimeout(entry.timer)
  entry.timer = undefined
  const elapsed = Date.now() - entry.startedAt
  entry.remaining = Math.max(800, entry.remaining - elapsed)
}

function resumeDismiss(entry: ActiveToast) {
  if (entry.duration <= 0 || entry.timer !== undefined) return
  scheduleDismiss(entry, entry.remaining)
}

export function showToast(
  rawText: string,
  options: ToastOptions = {}
): ToastHandle {
  const text = rawText.trim()
  if (!text) return { dismiss() {} }
  const container = ensureHost()
  if (!container) return { dismiss() {} }

  const tone: ToastTone = options.tone ?? 'info'
  const duration = options.sticky
    ? 0
    : (options.duration ??
      (tone === 'error' ? DEFAULT_ERROR_MS : DEFAULT_INFO_MS))

  const duplicate = active.find(
    (item) => item.text === text && item.tone === tone
  )
  if (duplicate) {
    duplicate.duration = duration
    scheduleDismiss(duplicate, duration)
    syncPopover(container, true)
    return { dismiss: duplicate.dismiss }
  }

  while (active.length >= MAX_TOASTS) {
    active[0]?.dismiss()
  }

  const element = document.createElement('div')
  element.className = 'toast'
  element.dataset.tone = tone
  element.setAttribute('role', tone === 'error' ? 'alert' : 'status')

  const label = document.createElement('span')
  label.className = 'toast-text'
  label.textContent = text

  let closed = false
  const id = nextId++
  const entry: ActiveToast = {
    id,
    text,
    tone,
    element,
    timer: undefined,
    duration,
    remaining: duration,
    startedAt: Date.now(),
    dismiss() {
      if (closed) return
      closed = true
      window.clearTimeout(entry.timer)
      const index = active.findIndex((item) => item.id === id)
      if (index !== -1) active.splice(index, 1)
      element.dataset.closing = 'true'
      window.setTimeout(() => {
        element.remove()
        if (active.length === 0 && host) syncPopover(host, false)
      }, REMOVE_DELAY_MS)
    }
  }

  element.append(label, createCloseButton(entry.dismiss))
  element.addEventListener('mouseenter', () => pauseDismiss(entry))
  element.addEventListener('mouseleave', () => resumeDismiss(entry))
  element.addEventListener('focusin', () => pauseDismiss(entry))
  element.addEventListener('focusout', () => resumeDismiss(entry))

  container.append(element)
  active.push(entry)
  syncPopover(container, true)
  scheduleDismiss(entry, duration)

  return { dismiss: entry.dismiss }
}

export function clearToasts() {
  for (const entry of active.slice()) entry.dismiss()
}
