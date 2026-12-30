import { isFlashcardDeleteKey } from './FlashcardDelete'
import type { Rating, ReviewCard } from './FlashcardStudy'

export function listenFlashcardStudyKeys({
  card,
  section,
  busy,
  pending,
  confirmDelete,
  flip,
  focusCard,
  rate
}: {
  card: ReviewCard | undefined
  section: { current: HTMLElement | null }
  busy: boolean
  pending: { rating: Rating | 'undo' } | null
  confirmDelete: () => void
  flip: () => void
  focusCard: () => void
  rate: (rating: Rating) => void
}) {
  const controller = new AbortController()
  function keydown(event: KeyboardEvent) {
    if (
      !card ||
      !section.current ||
      busy ||
      pending ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      document.querySelector(
        'dialog[open], [role="dialog"][aria-modal="true"]'
      ) ||
      (event.target instanceof Element &&
        (event.target.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
        ) ||
          (event.target !== document.body &&
            !section.current?.contains(event.target))))
    )
      return
    const control =
      event.target instanceof Element &&
      event.target.closest('button, a, [role="button"]')
    if (isFlashcardDeleteKey(event)) {
      if (
        !(event.target instanceof Element) ||
        !event.target.closest('.study-viewport, .study-controls')
      )
        return
      event.preventDefault()
      if (!event.repeat) confirmDelete()
    } else if (event.code === 'Space') {
      if (control) return
      event.preventDefault()
      if (!event.repeat) {
        flip()
        focusCard()
      }
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      if (control && !control.matches('[data-rating], .study-reveal')) return
      event.preventDefault()
      if (!event.repeat) rate(event.key === 'ArrowRight' ? 'remember' : 'again')
    }
  }
  document.addEventListener('keydown', keydown, { signal: controller.signal })
  return () => controller.abort()
}
