import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  buildFlashcardPrompt,
  formatFlashcardCount,
  parseFlashcardImport,
  type FlashcardImportCard,
  type FlashcardImportResult
} from '../lib/flashcard-import'
import './FlashcardImportDialog.css'

export function FlashcardImportDialog({
  decks,
  onClose,
  onImport,
  onImported
}: {
  decks: readonly string[]
  onClose: () => void
  onImport: (
    cards: FlashcardImportCard[],
    key: string,
    signal: AbortSignal
  ) => Promise<FlashcardImportResult>
  onImported: (result: FlashcardImportResult) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const copyButton = useRef<HTMLButtonElement>(null)
  const request = useRef<AbortController | null>(null)
  const submissionKey = useRef<{ raw: string; key: string } | null>(null)
  const copyTimer = useRef<number | undefined>(undefined)
  const title = useId()
  const description = useId()
  const inputId = useId()
  const validationErrorId = useId()
  const prompt = buildFlashcardPrompt(decks)
  const [raw, setRaw] = useState('')
  const [copyStatus, setCopyStatus] = useState<'idle' | 'done' | 'error'>(
    'idle'
  )
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState('')

  const trimmed = raw.trim()
  const parsed = trimmed ? parseFlashcardImport(raw) : undefined
  const validationError = parsed && !parsed.ok ? parsed.error : undefined

  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    copyButton.current?.focus({ preventScroll: true })
    return () => {
      request.current?.abort()
      element?.close()
    }
  }, [])

  useEffect(
    () => () => {
      if (copyTimer.current !== undefined)
        window.clearTimeout(copyTimer.current)
    },
    []
  )

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt)
      setCopyStatus('done')
    } catch {
      setCopyStatus('error')
    }
    if (copyTimer.current !== undefined) window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopyStatus('idle'), 2500)
  }

  async function submit() {
    if (request.current || !parsed?.ok) return
    const key =
      submissionKey.current?.raw === trimmed
        ? submissionKey.current.key
        : crypto.randomUUID()
    submissionKey.current = { raw: trimmed, key }

    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setSubmitError('')
    try {
      const result = await onImport(parsed.cards, key, controller.signal)
      if (controller.signal.aborted) return
      dialog.current?.close()
      onImported(result)
    } catch {
      if (!controller.signal.aborted) {
        setSubmitError('Не удалось сохранить карточки. Попробуйте ещё раз.')
        setBusy(false)
      }
    } finally {
      if (request.current === controller) request.current = null
    }
  }

  return (
    <dialog
      ref={dialog}
      className='flashcard-import-dialog'
      aria-labelledby={title}
      aria-describedby={description}
      onCancel={(event) => {
        event.preventDefault()
        if (!request.current) onClose()
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className='flashcard-import-content'>
          <h2 id={title}>Импорт карточек из ИИ</h2>
          <p id={description} className='flashcard-import-lead'>
            Скопируйте промпт, добавьте тему и название колоды. Отправьте его ИИ
            и вставьте сюда код из ответа.
          </p>

          <div className='flashcard-import-copy'>
            <button
              ref={copyButton}
              type='button'
              disabled={busy}
              onClick={() => void copyPrompt()}
            >
              <svg viewBox='0 0 16 16' aria-hidden='true'>
                <rect x='5.5' y='5.5' width='8' height='8' rx='1.5' />
                <path d='M10.5 3.5v-.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5' />
              </svg>
              Скопировать промпт
            </button>
            <output className='flashcard-import-copy-status'>
              {copyStatus === 'done' && 'Промпт скопирован'}
              {copyStatus === 'error' &&
                'Не удалось скопировать — откройте текст ниже'}
            </output>
          </div>

          <details className='flashcard-import-prompt'>
            <summary>Показать текст промпта</summary>
            <pre>{prompt}</pre>
          </details>

          <div className='flashcard-import-field'>
            <label htmlFor={inputId}>Ответ ИИ (JSON)</label>
            <textarea
              id={inputId}
              className='input'
              spellCheck={false}
              disabled={busy}
              placeholder='[{"deck": "Испанский", "front": "el gato", "back": "кот"}]'
              aria-invalid={validationError !== undefined}
              aria-describedby={validationError ? validationErrorId : undefined}
              value={raw}
              onChange={(event) => {
                setRaw(event.target.value)
                setSubmitError('')
              }}
            />
          </div>

          {parsed?.ok && (
            <output className='flashcard-import-ready'>
              Готово к импорту: {formatFlashcardCount(parsed.cards.length)} (
              {parsed.decks.join(', ')}).
            </output>
          )}
          <p
            id={validationErrorId}
            className='flashcard-import-error'
            aria-live='polite'
            aria-atomic='true'
          >
            {validationError}
          </p>
          {submitError && (
            <p className='flashcard-import-error' role='alert'>
              {submitError}
            </p>
          )}
        </div>
        <div className='flashcard-import-actions'>
          <button type='button' disabled={busy} onClick={onClose}>
            Отмена
          </button>
          <button
            type='submit'
            className='study-primary'
            disabled={busy || !parsed?.ok}
          >
            {busy ? 'Создаём…' : 'Создать карточки'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
