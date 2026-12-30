import Briefcase from '@phosphor-icons/core/regular/briefcase.svg?raw'
import Cards from '@phosphor-icons/core/regular/cards.svg?raw'
import DiceFive from '@phosphor-icons/core/regular/dice-five.svg?raw'
import FileText from '@phosphor-icons/core/regular/file-text.svg?raw'
import Globe from '@phosphor-icons/core/regular/globe.svg?raw'
import Pulse from '@phosphor-icons/core/regular/pulse.svg?raw'
import SquaresFour from '@phosphor-icons/core/regular/squares-four.svg?raw'
import { getCachedCardIconPath, loadCardIconPath } from './card-icon-lookup'
import type { NavIconName } from './space-navigation'

const SVG_NS = 'http://www.w3.org/2000/svg'

const rawIcons: Record<NavIconName, string> = {
  general: SquaresFour,
  medicine: Pulse,
  travel: Globe,
  catalog: Briefcase,
  flashcards: Cards,
  random: DiceFive,
  page: FileText
}

function createRawIcon(name: NavIconName): Element {
  const template = document.createElement('template')
  template.innerHTML = rawIcons[name].trim()
  const svg = template.content.firstElementChild
  if (svg) {
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('focusable', 'false')
    svg.classList.add('icon')
    return svg
  }
  const fallback = document.createElement('span')
  fallback.setAttribute('aria-hidden', 'true')
  return fallback
}

function createPathIcon(d: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 256 256')
  svg.setAttribute('fill', 'currentColor')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  svg.classList.add('icon')
  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', d)
  svg.append(path)
  return svg
}

export function createNavIcon(name: string): Element {
  if (Object.hasOwn(rawIcons, name)) {
    return createRawIcon(name as NavIconName)
  }
  const cached = getCachedCardIconPath(name)
  if (cached) return createPathIcon(cached)

  const placeholder = createRawIcon('page')
  if (name) {
    void loadCardIconPath(name)
      .then((d) => {
        if (d && placeholder.isConnected) {
          placeholder.replaceWith(createPathIcon(d))
        }
      })
      .catch(() => {})
  }
  return placeholder
}
