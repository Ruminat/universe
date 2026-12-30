import { useId, useLayoutEffect, useRef, useState } from 'react'
import { requestPrivate } from '../lib/private-api'
import type { Card } from './FlashcardContent'

export function isFlashcardDeleteKey(event: KeyboardEvent) {
  return (
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    (event.code === 'KeyD' || event.key.toLowerCase() === 'd')
  )
}

export function FlashcardDeleteButton({
  disabled,
  onClick
}: {
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type='button'
      className='study-quiet flashcard-delete'
      aria-label='Удалить карточку'
      aria-keyshortcuts='D'
      title='Удалить карточку (D)'
      disabled={disabled}
      onClick={onClick}
    >
      <svg viewBox='0 0 24 24' aria-hidden='true'>
        <path d='M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7' />
      </svg>
    </button>
  )
}

export function FlashcardDeleteDialog({
  card,
  onClose,
  trackDelete,
  onDeleted
}: {
  card: Card
  onClose: () => void
  trackDelete?: (deletion: Promise<Response>) => void
  onDeleted: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const confirmButton = useRef<HTMLButtonElement>(null)
  const request = useRef<AbortController | null>(null)
  const title = useId()
  const description = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    confirmButton.current?.focus({ preventScroll: true })
    return () => {
      request.current?.abort()
      element?.close()
    }
  }, [])

  async function confirm() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError(false)
    try {
      // A catalog deletion belongs to the deck list even after browser Back
      // unmounts the dialog. The controller still guards the dialog callbacks.
      const timeout = AbortSignal.timeout(10_000)
      const deletion = requestPrivate(`/api/v1/flashcards/${card.id}`, {
        method: 'DELETE',
        signal: trackDelete
          ? timeout
          : AbortSignal.any([controller.signal, timeout])
      })
      trackDelete?.(deletion)
      await deletion
      if (controller.signal.aborted) return
      dialog.current?.close()
      onDeleted()
    } catch {
      if (!controller.signal.aborted) {
        setError(true)
        setBusy(false)
      }
    } finally {
      request.current = null
    }
  }

  return (
    <dialog
      ref={dialog}
      className='flashcard-delete-dialog'
      aria-labelledby={title}
      aria-describedby={description}
      onKeyDown={(event) => {
        // Enter can open the dialog and remain held as focus moves to Delete.
        if (event.key === 'Enter' && event.repeat) event.preventDefault()
      }}
      onCancel={(event) => {
        event.preventDefault()
        if (!request.current) onClose()
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void confirm()
        }}
      >
        <h2 id={title}>Удалить карточку?</h2>
        {/* oxlint-disable jsx-a11y/no-noninteractive-tabindex -- Keyboard users need to scroll long questions. */}
        <section
          id={description}
          className='flashcard-delete-description'
          aria-label='Карточка и колода'
          tabIndex={0}
        >
          Карточка «<bdi>{card.front}</bdi>» будет удалена из колоды «
          <bdi>{card.deck}</bdi>».
        </section>
        {/* oxlint-enable jsx-a11y/no-noninteractive-tabindex */}
        {error && (
          <p role='alert'>Не удалось удалить карточку. Попробуйте ещё раз.</p>
        )}
        <div className='flashcard-delete-actions'>
          <button type='button' disabled={busy} onClick={onClose}>
            Отмена
          </button>
          <button
            ref={confirmButton}
            type='submit'
            className='flashcard-delete-confirm'
            aria-disabled={busy}
          >
            {busy ? 'Удаляем…' : 'Удалить'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
