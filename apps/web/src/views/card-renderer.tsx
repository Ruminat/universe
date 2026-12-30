import { Component, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { setupCopyButton } from '../components/CopyButton'

export type SectionCard = {
  id: string
  data: unknown
  element: ReactNode
  setup?: ((host: HTMLElement, signal: AbortSignal) => void) | undefined
}

type RenderableView = {
  data: unknown
  element: ReactNode
  version: string | undefined
  cards?: SectionCard[] | undefined
  setup?: ((host: HTMLElement, signal: AbortSignal) => void) | undefined
}

type MountedCard = {
  data: unknown
  host: HTMLElement
  root: ReturnType<typeof createRoot>
  interactions: AbortController
}

type DisplayedView = {
  data: unknown
  version: string | undefined
  cards: Map<string, MountedCard>
}

class ViewBoundary extends Component<
  { children: ReactNode; onError: () => void },
  { failed: boolean }
> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override componentDidCatch() {
    this.props.onError()
  }
  override render() {
    return this.state.failed ? null : this.props.children
  }
}

export function renderView(
  root: ReturnType<typeof createRoot>,
  element: ReactNode
) {
  let failed = false
  flushSync(() =>
    root.render(
      <ViewBoundary
        onError={() => {
          failed = true
        }}
      >
        {element}
      </ViewBoundary>
    )
  )
  if (failed) throw new Error('Unable to render page content')
}

function unmountCard({ interactions, root }: MountedCard) {
  interactions.abort()
  root.unmount()
}

function sameContent(a: unknown, b: unknown) {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

export function createCardDeck(
  container: HTMLElement,
  view: HTMLElement,
  callbacks: {
    onClearedSkeleton: () => void
    onAfterRender: () => void
  }
) {
  let displayed: DisplayedView | undefined
  let partial = false

  function render(result: RenderableView) {
    const { data, element, version } = result
    if (displayed && !partial && sameContent(displayed.data, data)) {
      displayed.version = version
      if (container.hasAttribute('data-content-stale')) {
        container.removeAttribute('data-content-stale')
        document.dispatchEvent(new Event('universe:content-ready'))
      }
      return
    }
    const previous = displayed?.cards
    const cards = new Map<string, MountedCard>()
    const prepared: MountedCard[] = []
    try {
      const sectionCards: SectionCard[] = result.cards ?? [
        {
          id: 'section',
          data,
          element,
          setup: result.setup
        }
      ]
      for (const card of sectionCards) {
        const existing = previous?.get(card.id)
        if (existing && sameContent(existing.data, card.data)) {
          cards.set(card.id, existing)
          continue
        }
        const host = document.createElement('div')
        host.className = 'widget-scope'
        const root = createRoot(host)
        const interactions = new AbortController()
        const mounted = { data: card.data, host, root, interactions }
        prepared.push(mounted)
        renderView(root, card.element)
        setupCopyButton(host)
        card.setup?.(host, interactions.signal)
        cards.set(card.id, mounted)
      }
    } catch (error) {
      prepared.forEach(unmountCard)
      throw new Error('Unable to prepare page content', { cause: error })
    }
    for (const [id, old] of previous ?? []) {
      if (cards.get(id) === old) continue
      old.host.remove()
      unmountCard(old)
    }
    let index = 0
    for (const { host } of cards.values()) {
      if (view.children[index] !== host)
        view.insertBefore(host, view.children[index] ?? null)
      index++
    }
    container.removeAttribute('data-awaiting-summary')
    callbacks.onClearedSkeleton()
    displayed = { data, version, cards }
    container.removeAttribute('data-content-stale')
    document.dispatchEvent(new Event('universe:content-ready'))
    callbacks.onAfterRender()
  }

  function clear() {
    displayed?.cards.forEach(unmountCard)
    view.replaceChildren()
    displayed = undefined
    partial = false
  }

  return {
    render,
    clear,
    hasDisplayed: () => displayed !== undefined,
    displayedVersion: () => displayed?.version,
    isPartial: () => partial,
    setPartial: (value: boolean) => {
      partial = value
    },
    getPendingCardRoot: (id: string) =>
      displayed?.cards.get('pending-' + id)?.root
  }
}
