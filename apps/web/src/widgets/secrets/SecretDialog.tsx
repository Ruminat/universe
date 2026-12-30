// Окно секрета: создание и правка. Новый секрет начинается с выбора типа — для номера телефона
// запоминаем тип, чтобы показывать и копировать части номера. На телефоне окно на весь экран.
//
// Главное правило окна: случайное нажатие не должно портить введённое. Поэтому кнопки строки поля —
// одна остановка Tab (Toolbar, внутри стрелки). Ctrl/⌘+Enter явно сохраняет форму.
// Удалённое поле можно вернуть, а закрыть с изменениями можно только после подтверждения.
import { useEffect, useRef, useState } from 'react'
import {
  Dialog,
  Heading,
  I18nProvider,
  Modal,
  ModalOverlay
} from 'react-aria-components'
import type { Field, Node, Secret } from '../../lib/vault'
import { parsePhone } from '../../lib/phone'
import * as Tree from '../../lib/vault-tree'
import { IconButton, useConfirm } from './ui'
import { SecretDialogFoot } from './SecretDialogFoot'
import { onSecretDialogKey, onSecretSaveKey } from './SecretDialogKeys'
import {
  filledSecretFields,
  secretDraftErrors,
  secretSnapshot,
  tidySecretValue
} from './SecretDraft'
import { SecretForm, type SecretFormStatus } from './SecretForm'
import {
  fieldsForSecretTemplate,
  SECRET_TEMPLATES,
  type SecretTemplate
} from './SecretTemplates'
import { SecretTypePicker } from './SecretTypePicker'

const ROOT = '__root'

type Props = {
  items: Node[]
  secret: Secret | null
  group: string | null
  // Предупреждение о скором автоскрытии: карточку за окном не видно
  notice: string
  onSave: (
    name: string,
    value: string,
    fields: Field[],
    groupId: string | null,
    phone: boolean
  ) => Promise<boolean>
  lastError: () => string
  // Есть ли несохранённое — чтобы при автоскрытии честно сказать, пропало ли что-то
  onDirty: (dirty: boolean) => void
  onClose: () => void
}

export function SecretDialog(p: Props) {
  const [step, setStep] = useState<'type' | 'form'>(p.secret ? 'form' : 'type')
  const [tpl, setTpl] = useState<SecretTemplate | null>(null)
  const [name, setName] = useState(p.secret?.name ?? '')
  const [value, setValue] = useState(p.secret?.value ?? '')
  const [fields, setFields] = useState<Field[]>(() =>
    structuredClone(p.secret?.fields ?? [])
  )
  const groups = Tree.groups(p.items)
  const start =
    p.group && groups.some((r) => r.node.id === p.group) ? p.group : ROOT
  const [group, setGroup] = useState<string>(start)
  const [busy, setBusy] = useState(false)
  // Ошибки показываются после первой попытки сохранить и дальше обновляются сразу при вводе
  const [tried, setTried] = useState(false)
  const [status, setStatus] = useState<SecretFormStatus>(null)
  const [confirm, confirmNode] = useConfirm()
  const formRef = useRef<HTMLFormElement>(null)
  // Куда поставить фокус после перерисовки (селектор внутри окна)
  const focusNext = useRef<string | null>(null)

  const filled = filledSecretFields(fields)
  const [initial] = useState(() => secretSnapshot(name, value, filled, group))
  const dirty = secretSnapshot(name, value, filled, group) !== initial
  const { onDirty } = p
  useEffect(() => {
    onDirty(dirty)
  }, [dirty, onDirty])

  const isPhone = p.secret?.type === 'phone' || tpl?.id === 'phone'
  const phone = isPhone ? parsePhone(value) : null
  const errors = secretDraftErrors({ name, value, isPhone, phone, filled })

  useEffect(() => {
    if (!focusNext.current) return
    document.querySelector<HTMLElement>(`.sd ${focusNext.current}`)?.focus()
    focusNext.current = null
  })

  const restore = () => {
    const u = status?.undo
    if (!u) return
    setFields((fs) => [...fs.slice(0, u.index), u.field, ...fs.slice(u.index)])
    // На безопасную кнопку: с фокусом на «Удалить» следующий Space снова удалил бы поле
    focusNext.current = `[data-field="${u.field.id}"] .fld-acts button`
    setStatus(null)
  }

  // Выбор типа: заполненное и своё остаётся, пустые нетронутые поля прошлого шаблона заменяются новыми
  const pick = (t: SecretTemplate) => {
    if (t !== tpl) {
      setTpl(t)
      setFields(fieldsForSecretTemplate(fields, tpl, t))
    }
    setStep('form')
    // Фокус туда, где продолжать: в название, если его нет, иначе в первое пустое значение
    focusNext.current = !name.trim()
      ? '[data-act="name"]'
      : '.fld-edit textarea:placeholder-shown, [data-act="change-type"]'
  }

  async function submit() {
    if (busy || step !== 'form') return
    setTried(true)
    const bad = errors.name
      ? '[data-act="name"]'
      : errors.value
        ? '[data-act="value"]'
        : fields.find((f) => errors.field(f))
    if (bad) {
      const sel =
        typeof bad === 'string' ? bad : `[data-field="${bad.id}"] input`
      document.querySelector<HTMLElement>(`.sd ${sel}`)?.focus()
      return
    }
    setBusy(true)
    setStatus(null)
    try {
      const ok = await p.onSave(
        name.trim(),
        phone?.full ?? tidySecretValue(value),
        filled.map((f) => ({
          ...f,
          name: f.name.trim(),
          value: tidySecretValue(f.value)
        })),
        group === ROOT ? null : group,
        isPhone
      )
      if (!ok) setStatus({ text: p.lastError() || 'Не сохранилось', bad: true })
    } catch (e) {
      setStatus({
        text: `Не сохранилось: ${e instanceof Error ? e.message : String(e)}`,
        bad: true
      })
    } finally {
      setBusy(false)
    }
  }

  async function tryClose() {
    if (
      dirty &&
      !(await confirm({
        title: 'Закрыть без сохранения?',
        text: 'Введённое пропадёт.',
        ok: 'Закрыть',
        danger: true
      }))
    ) {
      // Окно подтверждения могли открыть кликом мимо окна — тогда после его закрытия фокус уходит на body
      setTimeout(() => {
        if (document.activeElement?.closest('.sd-in')) return
        document
          .querySelector<HTMLElement>('.sd [data-act="name"], .sd .sd-type')
          ?.focus()
      }, 0)
      return
    }
    p.onClose()
  }

  const typeLabel = tpl?.label ?? SECRET_TEMPLATES.at(-1)?.label ?? 'Другое'
  const title = p.secret
    ? `Изменить «${p.secret.name}»`
    : step === 'type'
      ? 'Новый секрет'
      : `Новый секрет: ${typeLabel.toLowerCase()}`
  const valueLabel = isPhone
    ? 'Номер телефона'
    : p.secret
      ? 'Значение'
      : (tpl?.value ?? 'Значение')
  const hasInput = !!(name.trim() || value.trim() || filled.length)

  return (
    <I18nProvider locale='ru-RU'>
      <ModalOverlay
        className='vs-overlay'
        isOpen
        isDismissable
        onOpenChange={(open) => !open && void tryClose()}
      >
        <Modal className='vs sd'>
          <Dialog className='sd-dlg' aria-labelledby='sd-title'>
            {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Клавиатурные команды формы делегируются от её полей. */}
            <form
              aria-labelledby='sd-title'
              ref={formRef}
              className='sd-in'
              noValidate
              onKeyDownCapture={(e) => onSecretSaveKey(e, () => void submit())}
              onKeyDown={(e) => onSecretDialogKey(e, step, tpl, pick)}
              onSubmit={(e) => {
                e.preventDefault()
                void submit()
              }}
            >
              <header className='sd-head'>
                <Heading id='sd-title' slot='title'>
                  {title}
                </Heading>
                <span className='sp' />
                <IconButton
                  icon='close'
                  label='Закрыть'
                  placement='bottom'
                  onPress={() => void tryClose()}
                />
              </header>

              {p.notice && (
                <p className='sd-notice' role='alert'>
                  {p.notice}
                </p>
              )}

              {step === 'type' ? (
                <SecretTypePicker
                  selected={tpl}
                  hasInput={hasInput}
                  onPick={pick}
                />
              ) : (
                <SecretForm
                  secret={p.secret}
                  name={name}
                  setName={setName}
                  value={value}
                  setValue={setValue}
                  fields={fields}
                  setFields={setFields}
                  isPhone={isPhone}
                  valueLabel={valueLabel}
                  tpl={tpl}
                  tried={tried}
                  errors={errors}
                  groups={groups}
                  group={group}
                  setGroup={setGroup}
                  typeLabel={typeLabel}
                  setFocusTarget={(sel) => {
                    focusNext.current = sel
                  }}
                  setStatus={setStatus}
                  onChangeType={() => setStep('type')}
                />
              )}

              <SecretDialogFoot
                status={status}
                step={step}
                busy={busy}
                onRestore={restore}
                onClose={() => void tryClose()}
              />
            </form>
          </Dialog>
          {confirmNode}
        </Modal>
      </ModalOverlay>
    </I18nProvider>
  )
}
