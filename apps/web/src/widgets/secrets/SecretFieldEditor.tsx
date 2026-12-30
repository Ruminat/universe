// Строка поля секрета: название, значение и действия над полем.
import type { KeyboardEvent } from 'react'
import {
  FieldError,
  Input,
  TextField,
  ToggleButton,
  Toolbar,
  Tooltip,
  TooltipTrigger
} from 'react-aria-components'
import type { Field } from '../../lib/vault'
import { Icon, IconButton, isEditable } from './ui'
import { secretRaw, SecretAutoTextArea } from './SecretAutoTextArea'
import { secretViaKeyboard } from './SecretFocus'

export function SecretFieldEditor({
  field: f,
  index: i,
  count,
  error,
  onChange,
  onMove,
  onRemove
}: {
  field: Field
  index: number
  count: number
  error: string
  onChange: (patch: Partial<Field>) => void
  onMove: (d: number) => void
  onRemove: () => void
}) {
  const label = f.name.trim() || `поле ${i + 1}`
  // Alt+↑/↓ на кнопках строки переставляет поле.
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (
      isEditable(e.target) ||
      !e.altKey ||
      (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')
    )
      return
    e.preventDefault()
    e.stopPropagation()
    const d = e.key === 'ArrowUp' ? -1 : 1
    if (i + d < 0 || i + d >= count) return
    const target = e.target as HTMLElement
    onMove(d)
    requestAnimationFrame(() => target.focus())
  }
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Alt+стрелки делегируются от кнопок строки.
    <li
      className={`fld-edit${f.hidden ? ' masked' : ''}`}
      data-field={f.id}
      onKeyDownCapture={onKey}
    >
      <TextField
        className='fld-name'
        value={f.name}
        onChange={(v) => onChange({ name: v })}
        validationBehavior='aria'
        isInvalid={!!error}
        aria-label={`Название поля ${i + 1}`}
      >
        <Input
          {...secretRaw}
          autoCapitalize='sentences'
          placeholder='Название поля'
        />
        <FieldError className='sd-err'>{error}</FieldError>
      </TextField>
      <TextField
        className='fld-value'
        value={f.value}
        onChange={(v) => onChange({ value: v })}
        aria-label={`Значение: ${label}`}
      >
        <SecretAutoTextArea
          value={f.value}
          className='masked-blur'
          placeholder='Значение'
        />
      </TextField>
      {/* Одна остановка Tab на все кнопки строки, между ними — стрелки: Space при наборе не нажмёт «Удалить» */}
      {/* Вход в панель извне (Tab, Shift+Tab) — всегда на первую кнопку, а не на запомненную «Удалить» */}
      <span
        className='fld-acts-in'
        onFocus={(e) => {
          const from = e.relatedTarget as globalThis.Node | null
          if (!secretViaKeyboard() || (from && e.currentTarget.contains(from)))
            return
          const first = e.currentTarget.querySelector<HTMLElement>('button')
          if (first && e.target !== first) first.focus()
        }}
      >
        <Toolbar className='fld-acts' aria-label={`Действия: ${label}`}>
          <TooltipTrigger delay={400} closeDelay={0}>
            <ToggleButton
              className='icon'
              isSelected={!!f.hidden}
              onChange={(h) => onChange({ hidden: h })}
              aria-label={`Скрывать точками: ${label}`}
            >
              <Icon name={f.hidden ? 'lock' : 'unlock'} />
            </ToggleButton>
            <Tooltip className='vs-tip' offset={6}>
              {f.hidden
                ? 'Скрыто точками в списке — нажми, чтобы показывать открыто'
                : 'Видно в списке открыто — нажми, чтобы скрывать точками'}
            </Tooltip>
          </TooltipTrigger>
          <IconButton
            icon='up'
            label={`Выше: ${label}`}
            tip='Выше (Alt+↑)'
            data-act='up'
            isDisabled={i === 0}
            onPress={() => onMove(-1)}
          />
          <IconButton
            icon='down'
            label={`Ниже: ${label}`}
            tip='Ниже (Alt+↓)'
            data-act='down'
            isDisabled={i === count - 1}
            onPress={() => onMove(1)}
          />
          <IconButton
            icon='del'
            label={`Удалить: ${label}`}
            tip='Удалить поле'
            data-act='del'
            danger
            onPress={onRemove}
          />
        </Toolbar>
      </span>
    </li>
  )
}
