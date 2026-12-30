// Форма секрета: название, значение, поля и группа.
import type { Dispatch, SetStateAction } from 'react'
import {
  Button,
  FieldError,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  Select,
  SelectValue,
  TextField
} from 'react-aria-components'
import type { Field, Group } from '../../lib/vault'
import type { Row } from '../../lib/vault-tree'
import { Icon } from './ui'
import { secretRaw, SecretAutoTextArea } from './SecretAutoTextArea'
import { filledSecretFields } from './SecretDraft'
import { SecretFieldEditor } from './SecretFieldEditor'
import { secretViaKeyboard } from './SecretFocus'
import { newSecretField, type SecretTemplate } from './SecretTemplates'

export type SecretFormStatus = {
  text: string
  bad?: boolean
  undo?: { field: Field; index: number }
} | null

const ROOT = '__root'

export function SecretForm({
  secret,
  name,
  setName,
  value,
  setValue,
  fields,
  setFields,
  isPhone,
  valueLabel,
  tpl,
  tried,
  errors,
  groups,
  group,
  setGroup,
  typeLabel,
  setFocusTarget,
  setStatus,
  onChangeType
}: {
  secret: { name: string } | null
  name: string
  setName: (name: string) => void
  value: string
  setValue: (value: string) => void
  fields: Field[]
  setFields: Dispatch<SetStateAction<Field[]>>
  isPhone: boolean
  valueLabel: string
  tpl: SecretTemplate | null
  tried: boolean
  errors: {
    name: string
    value: string
    field: (f: Field) => string
  }
  groups: (Row & { node: Group })[]
  group: string
  setGroup: (group: string) => void
  typeLabel: string
  setFocusTarget: (selector: string) => void
  setStatus: Dispatch<SetStateAction<SecretFormStatus>>
  onChangeType: () => void
}) {
  const filled = filledSecretFields(fields)
  const set = (id: string, patch: Partial<Field>) =>
    setFields((fs) => fs.map((f) => (f.id === id ? { ...f, ...patch } : f)))
  const move = (i: number, d: number) => {
    const j = i + d
    const field = fields[i]
    if (!field || j < 0 || j >= fields.length) return
    // Кнопка, которой двигали, стала недоступной на краю списка — фокус на соседнюю, иначе он теряется
    if (j === 0 || j === fields.length - 1)
      setFocusTarget(
        `[data-field="${field.id}"] [data-act="${d < 0 ? 'down' : 'up'}"]`
      )
    setFields((fs) => {
      const next = [...fs]
      const a = next[i]
      const b = next[j]
      if (!a || !b) return fs
      ;[next[i], next[j]] = [b, a]
      return next
    })
  }
  const remove = (i: number) => {
    const f = fields[i]
    if (!f) return
    setFields((fs) => fs.filter((x) => x.id !== f.id))
    setStatus({
      text: `Поле «${f.name.trim() || 'без названия'}» удалено`,
      undo: { field: f, index: i }
    })
    setFocusTarget('[data-act="undo"]')
  }
  const addField = () => {
    const f = newSecretField()
    setFocusTarget(`[data-field="${f.id}"] input`)
    setFields((fs) => [...fs, f])
  }

  return (
    <div className='sd-scroll'>
      <TextField
        className='sd-field'
        value={name}
        onChange={setName}
        isRequired
        validationBehavior='aria'
        isInvalid={tried && !!errors.name}
        autoFocus={!!secret && secretViaKeyboard()}
      >
        <Label>Название</Label>
        <Input
          data-act='name'
          {...secretRaw}
          autoCapitalize='sentences'
          placeholder={`Например: ${tpl?.example ?? 'Карта Т-Банк'}`}
        />
        <FieldError className='sd-err'>{errors.name}</FieldError>
      </TextField>
      {/* Значение можно не заполнять, если есть поля: получается просто список пар */}
      <TextField
        className='sd-field'
        value={value}
        onChange={setValue}
        isRequired={isPhone || !filled.length}
        validationBehavior='aria'
        isInvalid={tried && !!errors.value}
      >
        <Label>
          {valueLabel}
          {!isPhone && filled.length > 0 && (
            <span className='sd-opt'> — необязательно</span>
          )}
        </Label>
        {isPhone ? (
          <Input
            {...secretRaw}
            data-act='value'
            type='tel'
            placeholder='+44 20 7946 0018'
          />
        ) : (
          <SecretAutoTextArea
            data-act='value'
            className='masked-blur'
            value={value}
            minRows={2}
          />
        )}
        <FieldError className='sd-err'>{errors.value}</FieldError>
      </TextField>

      <section className='sd-fields' aria-labelledby='sd-fields-h'>
        <h3 id='sd-fields-h'>Поля</h3>
        {fields.length > 0 && (
          <ul className='flds-edit'>
            {fields.map((f, i) => (
              <SecretFieldEditor
                key={f.id}
                field={f}
                index={i}
                count={fields.length}
                error={tried ? errors.field(f) : ''}
                onChange={(patch) => set(f.id, patch)}
                onMove={(d) => move(i, d)}
                onRemove={() => remove(i)}
              />
            ))}
          </ul>
        )}
        <div className='line'>
          <Button
            className='link with-icon'
            data-act='add-field'
            onPress={addField}
          >
            <Icon name='plus' />
            Добавить поле
          </Button>
          {fields.length > filled.length && (
            <span className='hint'>Пустые поля не сохранятся</span>
          )}
        </div>
      </section>

      {groups.length > 0 && (
        <Select
          className='sd-field'
          selectedKey={group}
          onSelectionChange={(k) => k != null && setGroup(String(k))}
        >
          <Label>Группа</Label>
          <Button className='select-btn'>
            <SelectValue />
            <Icon name='down' />
          </Button>
          <Popover className='vs-pop' placement='bottom start'>
            <ListBox className='vs-list'>
              <ListBoxItem id={ROOT} textValue='Без группы'>
                Без группы
              </ListBoxItem>
              {groups.map((r) => (
                <ListBoxItem
                  key={r.node.id}
                  id={r.node.id}
                  textValue={r.node.name}
                  style={{ paddingLeft: 10 + r.depth * 14 }}
                >
                  <Icon name='folder' />
                  <span>{r.node.name}</span>
                </ListBoxItem>
              ))}
            </ListBox>
          </Popover>
        </Select>
      )}

      {!secret && (
        <p className='sd-type-line'>
          Тип: {typeLabel}{' '}
          <Button
            className='link'
            data-act='change-type'
            onPress={onChangeType}
          >
            Сменить
          </Button>
        </p>
      )}
    </div>
  )
}
