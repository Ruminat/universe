import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { invalidateContentSummary } from '../lib/content-cache'
import type { ContentSummary } from '../lib/content-validation'
import {
  SpaceImportPartialError,
  applySpaceImport,
  buildSpaceImportPrompt,
  createSpaceImportProgress,
  parseSpaceImport,
  type SpaceImportApplyResult,
  type SpaceImportPlan,
  type SpaceImportProgress
} from '../lib/space-import'
import './SpaceImportDialog.css'

function pluralize(count: number, one: string, few: string, many: string) {
  const mod100 = count % 100
  const mod10 = count % 10
  if (mod100 >= 11 && mod100 <= 14) return many
  if (mod10 === 1) return one
  if (mod10 >= 2 && mod10 <= 4) return few
  return many
}

function formatPlanSummary(plan: SpaceImportPlan) {
  const parts: string[] = []
  if (plan.sections.length > 0) {
    parts.push(
      `сохранить ${plan.sections.length} ${pluralize(plan.sections.length, 'раздел', 'раздела', 'разделов')}`
    )
  }
  if (plan.pages.length > 0) {
    parts.push(
      `сохранить ${plan.pages.length} ${pluralize(plan.pages.length, 'страницу', 'страницы', 'страниц')}`
    )
  }
  if (plan.deletePages.length > 0) {
    parts.push(
      `удалить ${plan.deletePages.length} ${pluralize(plan.deletePages.length, 'страницу', 'страницы', 'страниц')}`
    )
  }
  if (plan.deleteSections.length > 0) {
    parts.push(
      `удалить ${plan.deleteSections.length} ${pluralize(plan.deleteSections.length, 'раздел', 'раздела', 'разделов')}`
    )
  }
  return `Готово к применению: ${parts.join(', ')}.`
}

export function SpaceImportDialog({
  navigation,
  onClose,
  onApplied
}: {
  navigation?: ContentSummary['navigation']
  onClose: () => void
  onApplied: (result: SpaceImportApplyResult) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const copyButton = useRef<HTMLButtonElement>(null)
  const request = useRef<AbortController | null>(null)
  const progress = useRef<SpaceImportProgress>(createSpaceImportProgress())
  const copyTimer = useRef<number | undefined>(undefined)
  const titleId = useId()
  const descriptionId = useId()
  const inputId = useId()
  const validationErrorId = useId()
  const prompt = buildSpaceImportPrompt(navigation)
  const [raw, setRaw] = useState('')
  const [copyStatus, setCopyStatus] = useState<'idle' | 'done' | 'error'>(
    'idle'
  )
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [deleteConfirmed, setDeleteConfirmed] = useState(false)

  const trimmed = raw.trim()
  const parsed = trimmed ? parseSpaceImport(raw) : undefined
  const validationError = parsed && !parsed.ok ? parsed.error : undefined
  const hasDeletes =
    parsed?.ok === true &&
    (parsed.plan.deletePages.length > 0 ||
      parsed.plan.deleteSections.length > 0)

  function resolveDeleteLabel(kind: 'page' | 'section', id: string) {
    const list = kind === 'page' ? navigation?.pages : navigation?.sections
    const found = list?.find((item) => item.id === id)
    return found ? `${found.title} (${id})` : id
  }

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
      if (copyTimer.current !== undefined) {
        window.clearTimeout(copyTimer.current)
      }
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
    if (request.current || !parsed?.ok || (hasDeletes && !deleteConfirmed))
      return

    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setSubmitError('')
    try {
      const result = await applySpaceImport(
        parsed.plan,
        controller.signal,
        progress.current
      )
      if (controller.signal.aborted) return
      dialog.current?.close()
      onApplied(result)
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof SpaceImportPartialError) {
          invalidateContentSummary()
          document.dispatchEvent(new Event('universe:space-imported'))
          setSubmitError(
            'Часть изменений уже сохранена, но импорт прервался. Нажмите «Применить», чтобы продолжить оставшиеся шаги без дублей.'
          )
        } else {
          setSubmitError(
            'Не удалось применить изменения. Проверьте данные и попробуйте ещё раз.'
          )
        }
        setBusy(false)
      }
    } finally {
      if (request.current === controller) request.current = null
    }
  }

  return (
    <dialog
      ref={dialog}
      className='space-import-dialog'
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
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
        <h2 id={titleId}>Настройка страниц с ИИ</h2>
        <p id={descriptionId} className='space-import-lead'>
          Скопируйте промпт и опишите ИИ нужные разделы и страницы. Вставьте
          блок кода JSON из ответа.
        </p>

        <div className='space-import-copy'>
          <button
            ref={copyButton}
            type='button'
            className='space-import-btn'
            disabled={busy}
            onClick={() => void copyPrompt()}
          >
            <svg viewBox='0 0 16 16' aria-hidden='true'>
              <rect x='5.5' y='5.5' width='8' height='8' rx='1.5' />
              <path d='M10.5 3.5v-.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5' />
            </svg>
            Скопировать промпт
          </button>
          <output className='space-import-copy-status'>
            {copyStatus === 'done' && 'Промпт скопирован'}
            {copyStatus === 'error' &&
              'Не удалось скопировать — откройте текст ниже'}
          </output>
        </div>

        <details className='space-import-prompt'>
          <summary>Показать текст промпта</summary>
          <pre>{prompt}</pre>
        </details>

        <div className='space-import-field'>
          <label htmlFor={inputId}>Ответ ИИ (JSON)</label>
          <textarea
            id={inputId}
            rows={8}
            spellCheck={false}
            disabled={busy}
            placeholder='{"sections": [{"id": "life", "title": "Быт"}], "pages": [...]}'
            aria-invalid={validationError !== undefined}
            aria-describedby={validationError ? validationErrorId : undefined}
            value={raw}
            onChange={(event) => {
              setRaw(event.target.value)
              progress.current = createSpaceImportProgress()
              setDeleteConfirmed(false)
              setSubmitError('')
            }}
          />
        </div>

        {parsed?.ok && (
          <output className='space-import-ready'>
            {formatPlanSummary(parsed.plan)}
          </output>
        )}
        {hasDeletes && parsed?.ok && (
          <div className='space-import-delete-confirm'>
            <p>Будут удалены:</p>
            <ul>
              {parsed.plan.deletePages.map((id) => (
                <li key={`page:${id}`}>
                  Страница: {resolveDeleteLabel('page', id)}
                </li>
              ))}
              {parsed.plan.deleteSections.map((id) => (
                <li key={`section:${id}`}>
                  Раздел: {resolveDeleteLabel('section', id)}
                </li>
              ))}
            </ul>
            <label>
              <input
                type='checkbox'
                checked={deleteConfirmed}
                disabled={busy}
                onChange={(event) => setDeleteConfirmed(event.target.checked)}
              />
              <span>Подтверждаю удаление указанных элементов</span>
            </label>
          </div>
        )}
        <p
          id={validationErrorId}
          className='space-import-error'
          aria-live='polite'
          aria-atomic='true'
        >
          {validationError}
        </p>
        {submitError && (
          <p className='space-import-error' role='alert'>
            {submitError}
          </p>
        )}

        <div className='space-import-actions'>
          <button
            type='button'
            className='space-import-btn'
            disabled={busy}
            onClick={onClose}
          >
            Отмена
          </button>
          <button
            type='submit'
            className='space-import-btn space-import-primary'
            disabled={busy || !parsed?.ok || (hasDeletes && !deleteConfirmed)}
          >
            {busy ? 'Применяем…' : 'Применить'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
