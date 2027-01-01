import { indexDocument, norm, type Entry } from '../lib/search'

const SKIP = 'script, style, svg, template, .sr-only'

function squash(value: string) {
  return value.replace(/\s+/g, ' ').trim()
}

export function spacePageFallbackEntry(
  href: string,
  page: string,
  title: string,
  description: string,
  text: string
): Entry {
  return {
    href,
    page,
    path: [],
    title,
    summary: description,
    text,
    item: false,
    hay: norm(`${page} ${title} ${description} ${text}`)
  }
}

export function textOutsideFolds(root: Element | null): string {
  if (!root) return ''
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const parts: string[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement
    if (
      !el ||
      el.closest(SKIP) ||
      el.closest('[data-fold]') ||
      el.closest('.vault-card')
    )
      continue
    parts.push(node.textContent ?? '')
  }
  return squash(parts.join(' '))
}

export function indexSpacePageRoot(
  root: Document | HTMLElement,
  href: string,
  page: string,
  title: string,
  description: string
): Entry[] {
  return [
    spacePageFallbackEntry(
      href,
      page,
      title,
      description,
      textOutsideFolds(root.querySelector('.space-page'))
    ),
    ...indexDocument(root, href, page)
  ]
}
