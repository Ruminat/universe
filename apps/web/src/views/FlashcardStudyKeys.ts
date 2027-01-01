import { isFlashcardDeleteKey } from './FlashcardDelete'
import type { Rating, ReviewCard } from './FlashcardStudy'

export type FlashcardShortcutEvent = {
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

export function isFlashcardUndoKey(event: FlashcardShortcutEvent) {
  return (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.code === 'KeyZ'
  )
}

export function isFlashcardHintKey(event: FlashcardShortcutEvent) {
  return (
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    event.code === 'KeyH'
  )
}

export const undoShortcut =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
    ? '⌘Z'
    : 'Ctrl+Z'

export function listenFlashcardStudyKeys({
  card,
  section,
  busy,
  pending,
  canUndo,
  revealed,
  confirmDelete,
  flip,
  focusCard,
  rate,
  undo,
  showHint
}: {
  card: ReviewCard | undefined
  section: { current: HTMLElement | null }
  busy: boolean
  pending: { rating: Rating | 'undo' } | null
  canUndo: boolean
  revealed: boolean
  confirmDelete: () => void
  flip: () => void
  focusCard: () => void
  rate: (rating: Rating) => void
  undo: () => void
  showHint: () => void
}) {
  const controller = new AbortController()
  function keydown(event: KeyboardEvent) {
    if (
      !section.current ||
      busy ||
      pending ||
      event.defaultPrevented ||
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
    if (isFlashcardUndoKey(event)) {
      if (!canUndo) return
      event.preventDefault()
      if (!event.repeat) undo()
      return
    }
    if (
      !card ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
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
    } else if (isFlashcardHintKey(event)) {
      if (!card.hint || revealed) return
      event.preventDefault()
      if (!event.repeat) showHint()
    }
  }
  document.addEventListener('keydown', keydown, { signal: controller.signal })
  return () => controller.abort()
}
