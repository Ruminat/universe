import { useId, useRef } from 'react'
import type { StudyMode } from '../lib/flashcard-storage'
import { Icon } from './FlashcardStudyCard'

const modes = [
  { id: 'plan', label: 'По плану', detail: 'Повторение и новые карточки' },
  {
    id: 'review',
    label: 'Только повторение',
    detail: 'По расписанию, без новых'
  },
  {
    id: 'practice',
    label: 'Свободная тренировка',
    detail: 'Знакомые карточки в случайном порядке. Расписание не изменится.'
  }
] as const

export function FlashcardModes({
  mode,
  disabled,
  onChange
}: {
  mode: StudyMode
  disabled: boolean
  onChange: (mode: StudyMode) => void
}) {
  const id = useId()
  const toggle = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLFieldSetElement>(null)
  return (
    <>
      <button
        ref={toggle}
        type='button'
        className='study-primary study-mode-toggle'
        aria-label='Режим занятия'
        popoverTarget={id}
        disabled={disabled}
      >
        <Icon name='chevron' />
      </button>
      <fieldset
        ref={panel}
        id={id}
        popover='auto'
        className='study-modes'
        aria-label='Режим занятия'
      >
        {modes.map(({ id, label, detail }) => (
          <button
            key={id}
            type='button'
            aria-pressed={mode === id}
            disabled={disabled}
            onClick={() => {
              panel.current?.hidePopover()
              toggle.current?.focus()
              onChange(id)
            }}
          >
            <span>
              {label}
              <small>{detail}</small>
            </span>
            {mode === id && <Icon name='check' />}
          </button>
        ))}
      </fieldset>
    </>
  )
}
