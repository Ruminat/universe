import type { Rating } from './FlashcardStudy'

export function dismissStudyCard(section: HTMLElement | null, rating: Rating) {
  const viewport = section?.querySelector<HTMLElement>('.study-viewport')
  const card = viewport?.querySelector<HTMLElement>('.flashcard')
  if (!section || !viewport || !card?.animate) return

  const layer = document.createElement('div')
  try {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const highlight = { borderColor: 'var(--rating-color)' }
      section
        .querySelector(`[data-rating="${rating}"]`)
        ?.animate([highlight, highlight, {}], 180)
      return
    }

    // Only the visual copy leaves. The next card can take focus and accept
    // another rating immediately, even on the last swipe before a page load.
    const rect = viewport.getBoundingClientRect()
    layer.className = 'study-flight'
    layer.inert = true
    layer.setAttribute('aria-hidden', 'true')
    layer.style.left = `${rect.left}px`
    layer.style.top = `${rect.top}px`
    layer.style.width = `${rect.width}px`
    layer.style.height = `${rect.height}px`
    const copy = card.cloneNode(true) as HTMLElement
    copy.classList.remove('flashcard')
    if (!card.dataset.dragging) copy.style.transformOrigin = ''
    copy.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'))
    copy.dataset.direction = rating === 'remember' ? 'right' : 'left'
    layer.append(copy)
    section.append(layer)

    const sign = rating === 'remember' ? 1 : -1
    const distance = Math.min(rect.width * 0.68, 340)
    const speed = Number(card.dataset.speed ?? 0)
    const animation = copy.animate(
      [
        { translate: '0 0', rotate: '0deg', opacity: 1 },
        { opacity: 0.35, offset: 0.25 },
        {
          translate: `${sign * distance}px var(--follow, -6px)`,
          rotate: `${sign * 6}deg`,
          opacity: 0
        }
      ],
      {
        duration: 225 - 35 * speed,
        easing: speed ? 'cubic-bezier(.18,.32,.55,1)' : 'ease-in-out',
        fill: 'forwards'
      }
    )
    // The next card and its sticky controls can be much higher than the
    // outgoing card, and focusing it can scroll the page during the exit.
    let frame: number
    const clip = () => {
      if (!layer.isConnected) return
      const controls = section.querySelector('.study-controls')
      const bottom = controls?.getBoundingClientRect().top ?? rect.bottom
      layer.style.clipPath = `inset(0 0 ${Math.max(0, rect.bottom - bottom)}px)`
      frame = requestAnimationFrame(clip)
    }
    frame = requestAnimationFrame(clip)
    animation.onfinish = animation.oncancel = () => {
      cancelAnimationFrame(frame)
      layer.remove()
    }
  } catch {
    // A visual effect must never prevent advancing a committed review.
    layer.remove()
  }
}
