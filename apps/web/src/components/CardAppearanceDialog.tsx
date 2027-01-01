import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties
} from 'react'
import { createPortal } from 'react-dom'
import {
  CARD_COLORS,
  cardColorToken,
  type CardColor
} from '../lib/card-appearance'
import { rememberCardIcon } from '../lib/card-icon-lookup'
import { CARD_ICONS, type CardIconEntry } from '../lib/card-icons.generated'
import { pinOpenedCardIcon } from './card-appearance-icons'
import './CardAppearanceDialog.css'

const PAGE_SIZE = 120

export interface CardAppearanceValue {
  title?: string | undefined
  icon?: string | undefined
  d?: string | undefined
  color?: CardColor | undefined
}

export interface CardAppearanceDialogProps {
  dialogTitle?: string
  titleLabel?: string
  defaultTitle: string
  defaultColor: CardColor
  defaultIconPath?: string | undefined
  defaultIconLabel?: string
  maxTitleLength?: number
  initial: CardAppearanceValue | undefined
  opener?: HTMLElement | null
  openerKey?: string
  onSave: (next: CardAppearanceValue) => void | Promise<void>
  onClose: () => void
}

function resolveInitialIcon(
  initial: CardAppearanceValue | undefined
): { icon: string; d: string } | undefined {
  if (!initial?.icon) return undefined
  if (initial.d) {
    rememberCardIcon(initial.icon, initial.d)
    return { icon: initial.icon, d: initial.d }
  }
  const found = CARD_ICONS.find((entry) => entry.n === initial.icon)
  if (!found) return undefined
  rememberCardIcon(found.n, found.d)
  return { icon: found.n, d: found.d }
}

export default function CardAppearanceDialog({
  dialogTitle = 'Название, иконка и цвет',
  titleLabel = 'Название',
  defaultTitle,
  defaultColor,
  defaultIconPath,
  defaultIconLabel = 'Без иконки',
  maxTitleLength = 64,
  initial,
  opener,
  openerKey,
  onSave,
  onClose
}: CardAppearanceDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const headingId = useId()
  const titleInputId = useId()
  const [title, setTitle] = useState(initial?.title ?? '')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [selectedColor, setSelectedColor] = useState<CardColor | undefined>(
    initial?.color
  )
  const [selectedIcon, setSelectedIcon] = useState<
    { icon: string; d: string } | undefined
  >(() => resolveInitialIcon(initial))
  const [openedIcon] = useState(() => selectedIcon?.icon)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) {
      dialog.showModal()
      titleRef.current?.focus({ preventScroll: true })
    }
    return () => {
      const restore = () => {
        const current =
          (opener?.isConnected ? opener : null) ??
          (openerKey
            ? document.querySelector<HTMLElement>(
                `[data-appearance-opener="${CSS.escape(openerKey)}"]`
              )
            : null)
        current?.focus({ preventScroll: true })
      }
      restore()
      requestAnimationFrame(restore)
    }
  }, [opener, openerKey])

  const matches = useMemo<readonly CardIconEntry[]>(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const found =
      terms.length === 0
        ? CARD_ICONS
        : CARD_ICONS.filter((entry) =>
            terms.every((term) => entry.s.includes(term))
          )
    return pinOpenedCardIcon(found, openedIcon, query)
  }, [openedIcon, query])

  const visible = useMemo(() => matches.slice(0, limit), [matches, limit])
  const effectiveColor = selectedColor ?? defaultColor
  const previewTitle = title.trim() || defaultTitle
  const previewIconPath = selectedIcon?.d ?? defaultIconPath
  const hasCustom = Boolean(title.trim() || selectedIcon || selectedColor)

  function handleQueryChange(value: string) {
    setQuery(value)
    setLimit(PAGE_SIZE)
  }

  function handleResetAll() {
    setTitle('')
    setSelectedIcon(undefined)
    setSelectedColor(undefined)
    setError('')
  }

  async function handleSubmit(event: {
    preventDefault(): void
    stopPropagation(): void
  }) {
    event.preventDefault()
    event.stopPropagation()
    if (busy) return
    const trimmedTitle = title.trim()
    const next: CardAppearanceValue = {}
    if (trimmedTitle && trimmedTitle !== defaultTitle) {
      next.title = trimmedTitle
    }
    if (selectedIcon) {
      rememberCardIcon(selectedIcon.icon, selectedIcon.d)
      next.icon = selectedIcon.icon
      next.d = selectedIcon.d
    }
    if (selectedColor) {
      next.color = selectedColor
    }
    setBusy(true)
    setError('')
    try {
      await onSave(next)
      dialogRef.current?.close()
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Не удалось сохранить изменения. Повтори попытку.'
      )
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target === dialog && !busy) dialog.close()
    }
    dialog.addEventListener('click', handleBackdropClick)
    return () => dialog.removeEventListener('click', handleBackdropClick)
  }, [busy])

  return createPortal(
    <dialog
      ref={dialogRef}
      className='card-appearance-dialog'
      aria-labelledby={headingId}
      onCancel={(event) => {
        if (busy) event.preventDefault()
      }}
      onClose={onClose}
    >
      <form
        className='card-appearance-panel'
        onSubmit={(event) => void handleSubmit(event)}
      >
        <header className='card-appearance-head'>
          <div className='card-appearance-heading'>
            <h2 id={headingId}>{dialogTitle}</h2>
            <p
              className='card-appearance-preview'
              style={
                {
                  '--tok': `var(${cardColorToken(effectiveColor)})`
                } as CSSProperties
              }
            >
              {previewIconPath && (
                <svg
                  className='card-appearance-preview-icon'
                  viewBox='0 0 256 256'
                  aria-hidden='true'
                >
                  <path d={previewIconPath} fill='currentColor' />
                </svg>
              )}
              <span>{previewTitle}</span>
            </p>
          </div>
          <button
            type='button'
            className='card-appearance-close'
            aria-label='Закрыть'
            disabled={busy}
            onClick={() => dialogRef.current?.close()}
          >
            <svg viewBox='0 0 16 16' aria-hidden='true'>
              <path
                d='M4 4l8 8M12 4l-8 8'
                fill='none'
                stroke='currentColor'
                strokeWidth='1.5'
                strokeLinecap='round'
              />
            </svg>
          </button>
        </header>

        <div className='card-appearance-section'>
          <div className='card-appearance-row-head'>
            <label htmlFor={titleInputId} className='meta'>
              {titleLabel}
            </label>
            {title.trim() && (
              <button
                type='button'
                className='card-appearance-link'
                disabled={busy}
                onClick={() => setTitle('')}
              >
                По умолчанию
              </button>
            )}
          </div>
          <input
            id={titleInputId}
            ref={titleRef}
            type='text'
            dir='auto'
            maxLength={maxTitleLength}
            disabled={busy}
            className='input card-appearance-search'
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={defaultTitle}
          />
        </div>

        <div className='card-appearance-section'>
          <div className='card-appearance-row-head'>
            <span className='meta'>Цвет</span>
            {selectedColor && (
              <button
                type='button'
                className='card-appearance-link'
                disabled={busy}
                onClick={() => setSelectedColor(undefined)}
              >
                По умолчанию
              </button>
            )}
          </div>
          <div className='card-appearance-colors'>
            {CARD_COLORS.map((item) => {
              const active = effectiveColor === item.id
              return (
                <button
                  key={item.id}
                  type='button'
                  className='card-color-swatch'
                  aria-label={item.label}
                  aria-pressed={active}
                  title={item.label}
                  disabled={busy}
                  style={
                    {
                      '--swatch': `var(${item.token})`
                    } as CSSProperties
                  }
                  onClick={() =>
                    setSelectedColor(
                      item.id === defaultColor ? undefined : item.id
                    )
                  }
                >
                  <span className='card-color-dot' aria-hidden='true' />
                </button>
              )
            })}
          </div>
        </div>

        <div className='card-appearance-section card-appearance-icons-section'>
          <div className='card-appearance-row-head'>
            <span className='meta'>
              Иконка · {matches.length} из {CARD_ICONS.length}
            </span>
            {selectedIcon && (
              <button
                type='button'
                className='card-appearance-link'
                disabled={busy}
                onClick={() => setSelectedIcon(undefined)}
              >
                {defaultIconLabel}
              </button>
            )}
          </div>
          <input
            type='search'
            className='input card-appearance-search'
            value={query}
            disabled={busy}
            onChange={(event) => handleQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              event.preventDefault()
            }}
            placeholder='Поиск иконок (travel, heart, медицина, деньги...)'
            aria-label='Поиск иконок'
          />
          {visible.length > 0 ? (
            <div
              className='card-appearance-grid'
              style={
                {
                  '--tok': `var(${cardColorToken(effectiveColor)})`
                } as CSSProperties
              }
            >
              {visible.map((entry) => {
                const active = selectedIcon?.icon === entry.n
                return (
                  <button
                    key={entry.n}
                    type='button'
                    aria-pressed={active}
                    className='card-icon-option'
                    title={entry.n}
                    aria-label={entry.n}
                    disabled={busy}
                    onClick={() => {
                      rememberCardIcon(entry.n, entry.d)
                      setSelectedIcon({ icon: entry.n, d: entry.d })
                    }}
                  >
                    <svg viewBox='0 0 256 256' aria-hidden='true'>
                      <path d={entry.d} fill='currentColor' />
                    </svg>
                  </button>
                )
              })}
            </div>
          ) : (
            <p className='meta card-appearance-empty'>
              Ничего не нашлось по запросу «{query.trim()}».
            </p>
          )}
          {matches.length > visible.length && (
            <button
              type='button'
              className='chip card-appearance-more'
              disabled={busy}
              onClick={() => setLimit((prev) => prev + PAGE_SIZE)}
            >
              Показать ещё ({matches.length - visible.length})
            </button>
          )}
        </div>

        {error && (
          <p className='card-appearance-error' role='alert'>
            {error}
          </p>
        )}

        <footer className='card-appearance-foot'>
          {hasCustom && (
            <button
              type='button'
              className='chip'
              disabled={busy}
              onClick={handleResetAll}
            >
              Сбросить всё
            </button>
          )}
          <div className='card-appearance-foot-actions'>
            <button
              type='button'
              className='chip'
              disabled={busy}
              onClick={() => dialogRef.current?.close()}
            >
              Отмена
            </button>
            <button
              type='submit'
              className='chip'
              aria-pressed='true'
              disabled={busy}
            >
              Сохранить
            </button>
          </div>
        </footer>
      </form>
    </dialog>,
    document.body
  )
}
