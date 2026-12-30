// Выбор типа нового секрета. Стрелки: ←/→ по порядку, ↑/↓ по столбцам сетки.
import type { KeyboardEvent } from 'react'
import { Button } from 'react-aria-components'
import { Icon } from './ui'
import { SECRET_TEMPLATES, type SecretTemplate } from './SecretTemplates'

export function SecretTypePicker({
  selected,
  hasInput,
  onPick
}: {
  selected: SecretTemplate | null
  hasInput: boolean
  onPick: (t: SecretTemplate) => void
}) {
  function onTypesKey(e: KeyboardEvent<HTMLElement>) {
    if (!['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(e.key))
      return
    const all = [...document.querySelectorAll<HTMLElement>('.sd .sd-type')]
    const i = all.indexOf(document.activeElement as HTMLElement)
    if (i < 0) return
    e.preventDefault()
    const n = all.length
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      all[(i + (e.key === 'ArrowRight' ? 1 : -1) + n) % n]?.focus()
      return
    }
    const first = all[0]
    if (!first) return
    const top = first.getBoundingClientRect().top
    const cols = Math.max(
      1,
      all.filter((b) => b.getBoundingClientRect().top === top).length
    )
    const row = Math.floor(i / cols)
    const last = Math.floor((n - 1) / cols)
    if (e.key === 'ArrowUp' && row > 0) all[i - cols]?.focus()
    if (e.key === 'ArrowDown' && row < last)
      all[Math.min(i + cols, n - 1)]?.focus()
  }

  return (
    <div className='sd-scroll'>
      <p className='sd-lead'>
        {selected && hasInput
          ? 'Введённое останется: заменятся только пустые поля прошлого типа.'
          : 'Что сохранить? Поля потом можно переименовать, убрать или добавить свои.'}
      </p>
      <ul className='sd-types' aria-label='Тип секрета'>
        {SECRET_TEMPLATES.map((t, i) => (
          <li key={t.id}>
            <Button
              className={`sd-type${selected === t ? ' on' : ''}`}
              aria-describedby={`sd-hint-${t.id}`}
              aria-current={selected === t}
              onKeyDown={onTypesKey}
              autoFocus={selected ? selected === t : i === 0}
              onPress={() => onPick(t)}
            >
              <span className='sd-type-name'>{t.label}</span>
              <span className='sd-type-hint' id={`sd-hint-${t.id}`}>
                {t.hint}
              </span>
            </Button>
          </li>
        ))}
      </ul>
      {selected && (
        <Button className='link with-icon' onPress={() => onPick(selected)}>
          <Icon name='back' />
          Вернуться к форме
        </Button>
      )}
    </div>
  )
}
