// Клавиши окна секрета: сохранить сочетанием и не отдавать набор командам страницы.
import type { KeyboardEvent } from 'react'
import {
  isComposingKey,
  isEditable,
  isSaveShortcut,
  isSearchShortcut
} from './ui'
import type { SecretTemplate } from './SecretTemplates'

// Ловим до кнопок: иначе Ctrl/⌘+Enter на кнопке в фокусе ещё и нажал бы её
export function onSecretSaveKey(
  e: KeyboardEvent<HTMLElement>,
  submit: () => void
) {
  if (!isSaveShortcut(e.nativeEvent)) return
  e.preventDefault()
  e.stopPropagation()
  if (!e.repeat) submit()
}

export function onSecretDialogKey(
  e: KeyboardEvent<HTMLElement>,
  step: 'type' | 'form',
  tpl: SecretTemplate | null,
  pick: (t: SecretTemplate) => void
) {
  if (isEditable(e.target)) {
    // Сохраняем стандартное поведение клавиш и не передаём их командам окна и страницы.
    if (e.key !== 'Tab') e.stopPropagation()
    if (isComposingKey(e.nativeEvent)) return
    // Enter в однострочном поле иначе отправит форму. Escape может закрыть окно.
    if (
      e.key === 'Escape' ||
      isSearchShortcut(e.nativeEvent) ||
      (e.key === 'Enter' && e.target instanceof HTMLInputElement)
    )
      e.preventDefault()
    return
  }
  if (e.key === 'Escape' && step === 'type' && tpl) {
    // Escape на экране типов при уже выбранном типе — назад к форме, а не закрытие окна
    e.preventDefault()
    e.stopPropagation()
    pick(tpl)
  }
}
