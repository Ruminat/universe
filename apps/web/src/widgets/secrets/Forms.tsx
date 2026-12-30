// Формы карточки: новый пин, создание сейфа, ключ с другого устройства
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { Button, Input, TextField } from 'react-aria-components'
import {
  type Card,
  type VaultAppearance,
  matchingKey
} from '../../lib/vault-setup'
import { AppearanceFields } from './Appearance'
import { Icon, PinBox } from './ui'

// Новый пин: из цифр, 4–12, оба поля совпадают
function usePinPair(say: (text: string, bad?: boolean) => void) {
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const ra = useRef<HTMLInputElement>(null)
  const rb = useRef<HTMLInputElement>(null)
  const check = () => {
    if (!/^\d{4,12}$/.test(a)) {
      say('Пин — от 4 до 12 цифр', true)
      ra.current?.focus()
      return null
    }
    if (a !== b) {
      say('Пины не совпадают', true)
      rb.current?.focus()
      return null
    }
    return a
  }
  const fields = (labels: [string, string]) => (
    <>
      <label className='pin-field'>
        <span>{labels[0]}</span>
        <PinBox value={a} onChange={setA} inputRef={ra} enterKeyHint='next' />
      </label>
      <label className='pin-field'>
        <span>{labels[1]}</span>
        <PinBox value={b} onChange={setB} inputRef={rb} enterKeyHint='done' />
      </label>
    </>
  )
  return { check, fields, first: ra }
}

export function RepinForm(p: {
  say: (text: string, bad?: boolean) => void
  onSave: (pin: string) => Promise<boolean>
  onCancel: () => void
}) {
  const pair = usePinPair(p.say)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    pair.first.current?.focus()
  }, [pair.first])
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Escape отменяет форму по всплывшему событию её поля.
    <form
      className='panel'
      aria-label='Смена пина'
      onSubmit={(e) => {
        e.preventDefault()
        const pin = pair.check()
        if (!pin) return
        setBusy(true)
        void p
          .onSave(pin)
          .catch(() => p.say('Не удалось сменить пин', true))
          .finally(() => setBusy(false))
      }}
      onKeyDown={(e) => e.key === 'Escape' && p.onCancel()}
    >
      <p>ПИН-код изменится только у этого сейфа.</p>
      <div className='line bottom'>
        {pair.fields(['Новый пин', 'Ещё раз'])}
        <Button type='submit' isDisabled={busy}>
          Сменить
        </Button>
        <Button className='link' onPress={p.onCancel}>
          Отмена
        </Button>
      </div>
    </form>
  )
}

function useMissingKey(device: string | undefined, source: string | undefined) {
  const [missing, setMissing] = useState<string | null>()
  useEffect(() => {
    let active = true
    async function check() {
      for (const dk of new Set([device, source])) {
        if (dk && !(await matchingKey(dk))) {
          if (active) setMissing(dk)
          return
        }
      }
      if (active) setMissing(null)
    }
    const imported = (event: Event) => {
      if (
        event instanceof CustomEvent &&
        [device, source].includes(event.detail)
      )
        void check()
    }
    void check()
    window.addEventListener('universe:vault-key', imported)
    return () => {
      active = false
      window.removeEventListener('universe:vault-key', imported)
    }
  }, [device, source])
  return missing
}

export function SetupForm(p: {
  deviceOnly: boolean
  autoFocus?: boolean
  appearance: VaultAppearance
  onPreview: (value: VaultAppearance) => void
  expected: string | undefined
  pinSource: Card | undefined
  onImport: (key: string, dk: string) => void
  cancel: (() => void) | undefined
  say: (text: string, bad?: boolean) => void
  onCreate: (
    pin: string,
    separateKey: boolean,
    separatePin: boolean,
    appearance: VaultAppearance
  ) => Promise<void>
}) {
  const pair = usePinPair(p.say)
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [separateKey, setSeparateKey] = useState(false)
  const [separatePin, setSeparatePin] = useState(false)
  const [pin, setPin] = useState('')
  const optionsId = useId()
  const options = useRef<HTMLDivElement>(null)
  const name = useRef<HTMLInputElement>(null)
  const shared = !separatePin && p.pinSource
  const missing = useMissingKey(
    separateKey ? undefined : p.expected,
    shared ? shared.dk : undefined
  )
  const currentPin = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (
      p.autoFocus &&
      missing === null &&
      !options.current?.contains(document.activeElement)
    )
      name.current?.focus()
  }, [p.autoFocus, missing])
  const cancel = p.cancel && (
    <Button isDisabled={busy} className='link' onPress={p.cancel}>
      Отмена
    </Button>
  )
  return (
    <>
      {missing === null && (
        <>
          <p>
            {p.deviceOnly
              ? 'Содержимое видно без ПИН-кода на устройствах с ключом этого сейфа.'
              : shared
                ? 'Введи действующий общий ПИН-код.'
                : `Придумай ${separatePin ? 'отдельный' : 'общий'} ПИН-код из 4–12 цифр.`}
          </p>
          <p className='muted'>
            {separateKey
              ? 'После создания сохрани отдельный ключ этого сейфа.'
              : p.expected
                ? 'Используется общий ключ устройства.'
                : 'Если ключа устройства ещё нет, он создастся автоматически.'}
          </p>
        </>
      )}
      {(p.expected || p.pinSource) && (
        <div className='vault-options' ref={options}>
          <Button
            className='link with-icon'
            aria-expanded={expanded}
            aria-controls={optionsId}
            onPress={() => setExpanded(!expanded)}
          >
            <Icon name='chev' />
            Дополнительные настройки
          </Button>
          <div className='vault-choices' id={optionsId} hidden={!expanded}>
            {p.expected && (
              <label>
                <input
                  type='checkbox'
                  checked={separateKey}
                  disabled={busy}
                  onChange={(e) => {
                    p.say('')
                    setSeparateKey(e.target.checked)
                  }}
                />
                Отдельный ключ устройства
              </label>
            )}
            {p.pinSource && (
              <label>
                <input
                  type='checkbox'
                  checked={separatePin}
                  disabled={busy}
                  onChange={(e) => {
                    p.say('')
                    setPin('')
                    setSeparatePin(e.target.checked)
                  }}
                />
                Отдельный ПИН-код
              </label>
            )}
          </div>
        </div>
      )}
      {missing ? (
        <ImportForm
          key={missing}
          autoFocus
          cancel={cancel}
          onImport={(k) => p.onImport(k, missing)}
          hint={
            !separateKey && missing === p.expected
              ? 'Для этого сейфа нужен общий ключ устройства.'
              : 'Для проверки ПИН-кода нужен ключ первого сейфа с ПИН-кодом.'
          }
        />
      ) : missing === null ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (busy) return
            const value = p.deviceOnly ? '' : shared ? pin : pair.check()
            if (value === null) return
            if (shared && !value) {
              p.say('Введи общий ПИН-код', true)
              currentPin.current?.focus()
              return
            }
            setBusy(true)
            void p
              .onCreate(value, separateKey, separatePin, {
                ...p.appearance,
                name: p.appearance.name?.trim() ?? ''
              })
              .catch(() => p.say('Не удалось создать сейф', true))
              .finally(() => {
                setBusy(false)
                setPin('')
                currentPin.current?.focus()
              })
          }}
        >
          <AppearanceFields
            value={p.appearance}
            change={p.onPreview}
            disabled={busy}
            nameRef={name}
          />
          <div className='line bottom'>
            {shared ? (
              <div className='pin-field'>
                <span>Общий ПИН-код</span>
                <PinBox
                  label='Общий ПИН-код'
                  value={pin}
                  onChange={setPin}
                  digits={false}
                  inputMode='text'
                  inputRef={currentPin}
                  busy={busy}
                  enterKeyHint='done'
                />
              </div>
            ) : (
              !p.deviceOnly && pair.fields(['Пин', 'Ещё раз'])
            )}
            <div className='line'>
              <Button type='submit' isDisabled={busy}>
                Создать
              </Button>
              {cancel}
            </div>
          </div>
        </form>
      ) : (
        <output>Проверяем ключ устройства…</output>
      )}
    </>
  )
}

export function ImportForm(p: {
  hint?: string
  autoFocus?: boolean
  cancel?: ReactNode
  onImport: (key: string) => void
}) {
  const [key, setKey] = useState('')
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (p.autoFocus) field.current?.focus()
  }, [p.autoFocus])
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        p.onImport(key)
      }}
    >
      <p>
        {p.hint ?? 'Секреты созданы на другом устройстве.'} Вставь сюда ключ. На
        другом устройстве открой карточку и выбери в настройках «Ключ
        устройства» — там есть QR-код для телефона.
      </p>
      <div className='line'>
        <TextField
          value={key}
          onChange={setKey}
          isRequired
          aria-label='Ключ устройства'
          className='grow'
        >
          <Input
            ref={field}
            autoComplete='off'
            spellCheck={false}
            placeholder='Ключ устройства'
          />
        </TextField>
        <Button type='submit'>
          {p.cancel ? 'Импортировать ключ' : 'Сохранить'}
        </Button>
        {p.cancel}
      </div>
    </form>
  )
}
