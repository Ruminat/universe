import type { ComponentPropsWithoutRef } from 'react'

const relativeBase = 'https://universe.invalid'

function hasControlChar(value: string) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

export function safeMarkdownHref(href: string | undefined): string | undefined {
  if (!href) return undefined
  const trimmed = href.trim()
  if (!trimmed || hasControlChar(trimmed)) return undefined
  if (trimmed.startsWith('#')) return trimmed
  if (trimmed.startsWith('/')) {
    try {
      const parsed = new URL(trimmed, relativeBase)
      if (parsed.origin === relativeBase && !parsed.pathname.startsWith('//')) {
        return parsed.pathname + parsed.search + parsed.hash
      }
    } catch {
      return undefined
    }
    return undefined
  }
  try {
    const parsed = new URL(trimmed)
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    )
      return parsed.href
  } catch {
    return undefined
  }
  return undefined
}

export function SafeMarkdownLink({
  href,
  className,
  children
}: ComponentPropsWithoutRef<'a'>) {
  const safe = safeMarkdownHref(href)
  if (!safe) return <span>{children}</span>
  const external = /^https?:/i.test(safe)
  return (
    <a
      href={safe}
      className={className}
      rel={external ? 'noopener noreferrer' : undefined}
      target={external ? '_blank' : undefined}
    >
      {children}
    </a>
  )
}
