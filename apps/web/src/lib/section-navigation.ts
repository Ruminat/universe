import {
  CONTENT_SUMMARY_CHANGED,
  lastConfirmedContentSummary
} from './content-cache'
import { pages as legacyPages } from './navigation-pages'
import { createNavIcon } from './nav-icons'
import {
  buildSpaceNavigation,
  homeSpacePage,
  parseSpacePageId,
  type NavLinkItem
} from './space-navigation'

let activateSection:
  ((url: URL, options?: { replace?: boolean }) => boolean) | undefined

const legacyTitles = new Map<string, string>(
  legacyPages.map((page) => [page.href, page.label])
)

export function currentSectionPath() {
  return location.pathname === '/login'
    ? '/login'
    : location.pathname.replace(/\/?$/, '/')
}

export function isNavigableSectionPath(pathname: string) {
  return (
    pathname === '/' ||
    legacyTitles.has(pathname) ||
    parseSpacePageId(pathname) !== undefined
  )
}

export function navigateToSection(url: URL, options?: { replace?: boolean }) {
  return activateSection?.(url, options) ?? false
}

export function rememberSectionScroll() {
  history.replaceState(
    { ...history.state, universeScrollY: window.scrollY },
    ''
  )
}

export function setSectionHeading(title: string) {
  document.title = title
  const heading = document.querySelector<HTMLElement>('h1.brand')
  if (heading) heading.textContent = title
}

function buildDesktopLink(item: NavLinkItem, current: boolean) {
  const link = document.createElement('a')
  link.href = item.href
  link.className = 'nav-link nav-page'
  link.setAttribute('aria-label', item.label)
  link.setAttribute('data-tip', item.label)
  if (current) link.setAttribute('aria-current', 'page')
  link.append(createNavIcon(item.icon))
  const label = document.createElement('span')
  label.className = 'nav-label'
  label.setAttribute('aria-hidden', 'true')
  label.textContent = item.label
  link.append(label)
  return link
}

function buildMobileLink(item: NavLinkItem, current: boolean) {
  const link = document.createElement('a')
  link.href = item.href
  if (current) link.setAttribute('aria-current', 'page')
  link.append(createNavIcon(item.icon))
  const text = document.createElement('span')
  const label = document.createElement('span')
  label.className = 'nav-drawer-label'
  label.textContent = item.label
  text.append(label)
  if (item.description) {
    const desc = document.createElement('span')
    desc.className = 'nav-drawer-description'
    desc.textContent = item.description
    text.append(desc)
  }
  link.append(text)
  return link
}

// Direct links and new tabs keep their normal browser behavior.
export function installSectionNavigation(
  change: (path: string, focusHeading: boolean, restoreScroll?: number) => void
) {
  const menus = Array.from(
    document.querySelectorAll<HTMLElement>('[data-section-links]')
  )
  const logoLink = document.querySelector<HTMLAnchorElement>('.nav-logo')
  let path = currentSectionPath()
  const dynamicTitles = new Map<string, string>()

  function titleForPath(
    target: string,
    summary?: ReturnType<typeof lastConfirmedContentSummary>
  ) {
    const dynamic = dynamicTitles.get(target)
    if (dynamic) return dynamic
    if (target === '/') return homeSpacePage(summary)?.title ?? 'Universe'
    return legacyTitles.get(target)
  }

  function updateLinks() {
    const summary = lastConfirmedContentSummary()
    const model = buildSpaceNavigation(summary, path)
    dynamicTitles.clear()
    for (const item of model.items) dynamicTitles.set(item.href, item.label)
    if (logoLink) {
      if (path === '/') logoLink.setAttribute('aria-current', 'page')
      else logoLink.removeAttribute('aria-current')
    }

    const focused = document.activeElement
    for (const menu of menus) {
      const mobile = menu.classList.contains('nav-drawer-links')
      const focusedHref =
        focused instanceof HTMLAnchorElement && menu.contains(focused)
          ? focused.pathname
          : undefined
      const fragment = document.createDocumentFragment()
      if (mobile && model.home) {
        fragment.append(buildMobileLink(model.home, model.home.href === path))
      }
      for (const group of model.groups) {
        const wrapper = document.createElement('div')
        wrapper.className = mobile ? 'nav-drawer-group' : 'nav-page-group'
        wrapper.setAttribute('data-section-group', '')
        wrapper.toggleAttribute('data-multiple', group.multiple)
        if (mobile && group.title) {
          const title = document.createElement('h3')
          title.className = 'nav-drawer-group-title'
          title.textContent = group.title
          wrapper.append(title)
        }
        for (const item of group.items) {
          const current = item.href === path
          wrapper.append(
            mobile
              ? buildMobileLink(item, current)
              : buildDesktopLink(item, current)
          )
        }
        fragment.append(wrapper)
      }
      if (mobile && model.items.length === 0 && !model.home) {
        const empty = document.createElement('p')
        empty.className = 'nav-drawer-empty'
        empty.textContent = 'Страниц пока нет'
        fragment.append(empty)
      }
      menu.replaceChildren(fragment)
      menu.toggleAttribute('data-grouped', model.grouped)

      if (focusedHref) {
        const same = Array.from(menu.querySelectorAll('a')).find(
          (link) => link.pathname === focusedHref
        )
        const fallback = menu.querySelector<HTMLAnchorElement>('a')
        ;(same ?? fallback)?.focus({ preventScroll: true })
      }
    }

    const activeTitle = titleForPath(path, summary)
    if (activeTitle && path !== '/login') setSectionHeading(activeTitle)
  }

  updateLinks()
  document.addEventListener(CONTENT_SUMMARY_CHANGED, updateLinks)

  function activate(focusHeading: boolean, restoreScroll?: number) {
    const next = currentSectionPath()
    if ((!isNavigableSectionPath(next) && next !== '/login') || next === path)
      return
    path = next
    updateLinks()
    document.dispatchEvent(new Event('universe:section-changed'))
    change(path, focusHeading, restoreScroll)
  }

  activateSection = (url, options) => {
    const target = url.pathname.replace(/\/?$/, '/')
    if (url.origin !== location.origin || !isNavigableSectionPath(target))
      return false
    if (target === path) return false
    if (options?.replace) {
      history.replaceState(null, '', url)
    } else {
      if (!document.documentElement.classList.contains('nav-drawer-open'))
        rememberSectionScroll()
      history.pushState(null, '', url)
    }
    activate(true)
    return true
  }

  document.addEventListener('click', (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    )
      return
    const link =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>('a[href]')
        : null
    if (
      !link ||
      link.target ||
      link.hasAttribute('download') ||
      link.relList.contains('external')
    )
      return
    if (navigateToSection(new URL(link.href))) event.preventDefault()
    else if (link.closest('.nav') && link.href === location.href)
      event.preventDefault()
  })

  window.addEventListener('popstate', (event) => {
    const y: unknown = event.state?.universeScrollY
    activate(false, typeof y === 'number' ? y : undefined)
  })
  return () => activate(true)
}
