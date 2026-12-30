// Общие кусочки карточки секретов: иконки, кнопка-иконка с подсказкой, поле пина, диалог подтверждения
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type Ref
} from 'react'
import {
  Button,
  Dialog,
  Heading,
  Modal,
  ModalOverlay,
  Tooltip,
  TooltipTrigger,
  type ButtonProps
} from 'react-aria-components'

export function VaultPending({ fold }: { fold: HTMLElement | null }) {
  // Base.astro может раскрыть карточку до загрузки модуля Secrets.
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!fold) return () => {}
      const observer = new MutationObserver(notify)
      observer.observe(fold, {
        attributes: true,
        attributeFilter: ['data-open']
      })
      return () => observer.disconnect()
    },
    [fold]
  )
  const open = useSyncExternalStore(
    subscribe,
    () => fold?.dataset.open === 'true'
  )
  if (!open) return null
  return (
    <output
      aria-label='Открываем сейф'
      className='placeholder-body vault-placeholder'
    >
      <i />
      <i />
      <i />
    </output>
  )
}

const ICONS = {
  plus: '<path d="M8 3v10M3 8h10"/>',
  groups:
    '<path d="M1.5 3.5a1 1 0 0 1 1-1h3l1.2 1.3h6.8a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z"/><path d="M5 8h6M5 10.5h4"/>',
  lock: '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
  unlock:
    '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7"/>',
  gear: '<circle cx="8" cy="8" r="2.2"/><path d="M8 1.5v1.8M8 12.7v1.8M14.5 8h-1.8M3.3 8H1.5M12.6 3.4l-1.3 1.3M4.7 11.3l-1.3 1.3M12.6 12.6l-1.3-1.3M4.7 4.7L3.4 3.4"/><circle cx="8" cy="8" r="4.6"/>',
  undo: '<path d="M5 3L2 6l3 3"/><path d="M2 6h7.5a3.5 3.5 0 0 1 0 7H6"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  show: '<path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/>',
  hide: '<path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/><path d="M2.5 13.5l11-11"/>',
  copy: '<g class="copy-icon"><rect x="5.5" y="5.5" width="8" height="8.5" rx="1.5"/><path d="M10.5 5.5V3.5a1.5 1.5 0 0 0-1.5-1.5H4a1.5 1.5 0 0 0-1.5 1.5V9A1.5 1.5 0 0 0 4 10.5h1.5"/></g><path class="copy-check" d="M2.5 8l3.5 3.5 7.5-7.5"/>',
  edit: '<path d="M10.5 2.5l3 3-8 8H2.5v-3z"/><path d="M9 4l3 3"/>',
  del: '<path d="M2.5 4.5h11M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M4 4.5l.7 9a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9l.7-9"/>',
  chev: '<path d="M6 4l4 4-4 4"/>',
  down: '<path d="M4 6l4 4 4-4"/>',
  up: '<path d="M4 10l4-4 4 4"/>',
  back: '<path d="M10 4L6 8l4 4"/>',
  folder:
    '<path d="M1.5 4a1 1 0 0 1 1-1h3.6l1.4 1.5h6a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z"/>',
  sub: '<path d="M1.5 4a1 1 0 0 1 1-1h3.6l1.4 1.5h6a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z"/><path d="M8 6.8v4M6 8.8h4"/>',
  key: '<circle cx="5" cy="11" r="2.8"/><path d="M7 9l6.5-6.5M10.5 5.5l2 2M12 4l1.5 1.5"/>',
  star: '<path d="M8 1.5l2 4 4.5.7-3.2 3.2.8 4.6L8 11.8l-4.1 2.2.8-4.6L1.5 6.2 6 5.5z"/>',
  card: '<rect x="1.5" y="3.5" width="13" height="9" rx="1.5"/><path d="M1.5 6.5h13M4 9.5h3"/>',
  move: '<path d="M2.5 8h8M8 5l3 3-3 3"/><path d="M13.5 3v10"/>',
  grip: '<path d="M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01"/>'
}
export type IconName = keyof typeof ICONS

export function Icon({
  name,
  className
}: {
  name: IconName
  className?: string
}) {
  return (
    <svg
      viewBox='0 0 16 16'
      aria-hidden='true'
      className={className}
      dangerouslySetInnerHTML={{ __html: ICONS[name] }}
    />
  )
}

type IconButtonProps = Omit<ButtonProps, 'children' | 'className'> & {
  icon: IconName
  label: string
  tip?: string
  danger?: boolean
  className?: string
  placement?: 'top' | 'bottom' | 'left' | 'right'
  ref?: Ref<HTMLButtonElement>
}

// Кнопка-иконка: подсказка всплывает поверх страницы и сама уходит от краёв экрана
export function IconButton({
  icon,
  label,
  tip = label,
  danger,
  className = '',
  placement = 'top',
  ref,
  ...rest
}: IconButtonProps) {
  return (
    <TooltipTrigger delay={400} closeDelay={0}>
      <Button
        {...rest}
        ref={ref}
        aria-label={label}
        className={`icon${danger ? ' danger' : ''} ${className}`.trim()}
      >
        <Icon name={icon} />
      </Button>
      <Tooltip className='vs-tip' placement={placement} offset={6}>
        {tip}
      </Tooltip>
    </TooltipTrigger>
  )
}

// ---- Пин: клетки-точки поверх невидимого поля с цифровой клавиатурой ----

type PinBoxProps = {
  value: string
  onChange: (v: string) => void
  // При известной длине показываем ровно столько клеток.
  len?: number
  digits?: boolean
  inputMode?: 'text' | 'numeric'
  bad?: boolean
  busy?: boolean
  label?: string
  describedBy?: string
  invalid?: boolean
  enterKeyHint?: 'go' | 'next' | 'done'
  inputRef?: Ref<HTMLInputElement>
  onFocus?: () => void
  className?: string
}

export function PinBox({
  value,
  onChange,
  len,
  digits = true,
  inputMode = digits ? 'numeric' : 'text',
  bad,
  busy,
  label,
  describedBy,
  invalid,
  enterKeyHint = 'go',
  inputRef,
  onFocus,
  className = ''
}: PinBoxProps) {
  const [focused, setFocused] = useState(false)
  const own = useRef<HTMLInputElement | null>(null)
  const n = value.length
  const max = digits ? 12 : 32
  // Длинный пин неизвестной длины — не больше 12 клеток, чтобы заголовок не разъезжался
  const total = Math.min(
    12,
    len ? Math.max(len, n) : Math.max(4, Math.min(n + 1, max))
  )
  // Курсор всегда в конце: клетки рисуют ввод по порядку, вставка в середину давала бы чужой пин
  const toEnd = () =>
    requestAnimationFrame(() =>
      own.current?.setSelectionRange(
        own.current.value.length,
        own.current.value.length
      )
    )
  useImperativeHandle(inputRef, () => own.current!, [])
  return (
    <span
      className={`pin-box${total > 8 ? ' many' : ''}${bad ? ' bad' : ''}${busy ? ' busy' : ''} ${className}`.trim()}
    >
      <input
        ref={own}
        type='text'
        inputMode={inputMode}
        autoComplete='off'
        autoCapitalize='off'
        autoCorrect='off'
        spellCheck={false}
        enterKeyHint={enterKeyHint}
        maxLength={max}
        aria-label={label}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        data-1p-ignore=''
        data-lpignore='true'
        data-bwignore=''
        value={value}
        onChange={(e) => {
          const v = digits ? e.target.value.replace(/\D/g, '') : e.target.value
          onChange(v)
        }}
        onFocus={() => {
          setFocused(true)
          toEnd()
          onFocus?.()
        }}
        onBlur={() => setFocused(false)}
        onClick={toEnd}
        onKeyUp={toEnd}
        onSelect={toEnd}
      />
      <span className='dots' aria-hidden='true'>
        {Array.from({ length: total }, (_, i) => (
          <i
            key={i}
            className={i < n ? 'on' : i === n && focused ? 'cur' : ''}
          />
        ))}
      </span>
    </span>
  )
}

// Встряска поля: класс снимается и ставится заново, чтобы анимация повторялась
export function useShake(): [boolean, () => void, () => void] {
  const [bad, setBad] = useState(false)
  const shake = () => {
    setBad(false)
    requestAnimationFrame(() => setBad(true))
  }
  return [bad, shake, () => setBad(false)]
}

// ---- Подтверждение вместо window.confirm ----

type Ask = {
  title: string
  text?: string
  ok: string
  danger?: boolean
  resolve: (ok: boolean) => void
}

export function useConfirm(): [
  (a: Omit<Ask, 'resolve'>) => Promise<boolean>,
  ReactNode
] {
  const [ask, setAsk] = useState<Ask | null>(null)
  const confirm = (a: Omit<Ask, 'resolve'>) =>
    new Promise<boolean>((resolve) => setAsk({ ...a, resolve }))
  const done = (ok: boolean) => {
    ask?.resolve(ok)
    setAsk(null)
  }
  const node = (
    <ModalOverlay
      className='vs-overlay'
      isOpen={!!ask}
      isDismissable
      onOpenChange={(open) => !open && done(false)}
    >
      <Modal className='vs vs-confirm'>
        <Dialog role='alertdialog' className='vs-confirm-in'>
          <Heading slot='title'>{ask?.title}</Heading>
          {ask?.text && <p>{ask.text}</p>}
          <div className='line end'>
            {/* Опасное действие — фокус на «Отмена», чтобы случайный Enter ничего не удалил */}
            <Button
              className='link'
              autoFocus={!!ask?.danger}
              onPress={() => done(false)}
            >
              Отмена
            </Button>
            <Button
              className={ask?.danger ? 'bad-fill' : ''}
              autoFocus={!ask?.danger}
              onPress={() => done(true)}
            >
              {ask?.ok}
            </Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
  return [confirm, node]
}

// Окончание слова «цифра» после числа
export const digitsWord = (n: number) =>
  n % 10 === 1 && n % 100 !== 11
    ? 'цифра'
    : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20)
      ? 'цифры'
      : 'цифр'

// Пока компонент показан, следить за значением без перерисовок
export function useLatest<T>(v: T) {
  const r = useRef(v)
  useLayoutEffect(() => {
    r.current = v
  }, [v])
  return r
}

export function isEditable(target: EventTarget | null) {
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement
  )
    return !target.readOnly && !target.disabled
  return target instanceof HTMLElement && target.isContentEditable
}

const isMac =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export const saveShortcut = isMac ? '⌘+Enter' : 'Ctrl+Enter'

export function isComposingKey(event: KeyboardEvent) {
  // На границе композиции isComposing может быть false при сохранённом коде IME.
  return event.isComposing || event.keyCode === 229
}

function hasShortcutModifier(event: KeyboardEvent) {
  return (
    !event.altKey &&
    !event.shiftKey &&
    (isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
  )
}

export function isSaveShortcut(event: KeyboardEvent) {
  return (
    event.key === 'Enter' &&
    hasShortcutModifier(event) &&
    !isComposingKey(event)
  )
}

export function isSearchShortcut(event: KeyboardEvent) {
  return event.code === 'KeyK' && hasShortcutModifier(event)
}

export function useInterval(fn: () => void, ms: number) {
  const f = useLatest(fn)
  useEffect(() => {
    const t = window.setInterval(() => f.current(), ms)
    return () => clearInterval(t)
  }, [ms, f])
}
