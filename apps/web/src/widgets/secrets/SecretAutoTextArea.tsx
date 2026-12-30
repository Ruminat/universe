// Поле значения растёт по содержимому. Где нет CSS field-sizing (Firefox, старый Safari) — подгоняем высоту сами.
import { useLayoutEffect, useRef, type Ref } from 'react'
import { TextArea } from 'react-aria-components'

// Атрибуты для полей с секретами: телефон не должен ничего исправлять и делать заглавной первую букву пароля
export const secretRaw = {
  autoComplete: 'off',
  autoCapitalize: 'off',
  autoCorrect: 'off',
  spellCheck: false
} as const

const sizesItself =
  typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content')

export function SecretAutoTextArea({
  value,
  minRows = 1,
  className,
  ...rest
}: {
  value: string
  minRows?: number
  className?: string
  placeholder?: string
  'data-act'?: string
  ref?: Ref<HTMLTextAreaElement>
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || sizesItself) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 2}px`
  }, [value])
  return (
    <TextArea
      ref={ref}
      {...rest}
      {...secretRaw}
      className={`react-aria-TextArea auto-grow ${className ?? ''}`.trim()}
      rows={minRows}
      enterKeyHint='enter'
      style={{ '--min-rows': minRows } as React.CSSProperties}
    />
  )
}
