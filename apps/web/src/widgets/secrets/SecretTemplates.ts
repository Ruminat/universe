// Шаблоны нового секрета: тип задаёт подпись значения и пустые поля.
import type { Field } from '../../lib/vault'

export type SecretTemplate = {
  id: string
  label: string
  hint: string
  value: string
  example: string
  fields: [name: string, hidden?: boolean][]
}

export const SECRET_TEMPLATES: SecretTemplate[] = [
  {
    id: 'card',
    label: 'Карта',
    hint: 'Номер, срок действия, CVC, секретное слово',
    value: 'Номер карты',
    example: 'Карта Т-Банк',
    fields: [
      ['Срок действия'],
      ['CVC', true],
      ['Секретное слово', true],
      ['Банк'],
      ['Держатель']
    ]
  },
  {
    id: 'passport',
    label: 'Паспорт',
    hint: 'Серия и номер, ФИО, кем и когда выдан',
    value: 'Серия и номер',
    example: 'Паспорт РФ',
    fields: [
      ['ФИО'],
      ['Дата рождения'],
      ['Кем выдан'],
      ['Код подразделения'],
      ['Дата выдачи']
    ]
  },
  {
    id: 'intl',
    label: 'Загранпаспорт',
    hint: 'Номер, Legal Name, даты выдачи и окончания',
    value: 'Номер',
    example: 'Загранпаспорт',
    fields: [
      ['Legal Name'],
      ['Дата рождения'],
      ['Кем выдан'],
      ['Дата выдачи'],
      ['Срок действия']
    ]
  },
  {
    id: 'account',
    label: 'Аккаунт',
    hint: 'Пароль, логин, сайт, резервные коды',
    value: 'Пароль',
    example: 'Почта Gmail',
    fields: [['Логин'], ['Сайт'], ['Резервные коды', true]]
  },
  {
    id: 'phone',
    label: 'Номер телефона',
    hint: 'Международный номер с кодом страны',
    value: 'Номер телефона',
    example: 'Рабочий телефон',
    fields: []
  },
  {
    id: 'custom',
    label: 'Свои поля',
    hint: 'Значение и любые пары «название — значение»',
    value: 'Значение',
    example: 'Роутер',
    fields: []
  }
]

export const newSecretField = (name = '', hidden = false): Field => ({
  id: crypto.randomUUID(),
  name,
  value: '',
  hidden
})

// Выбор типа: заполненное и своё остаётся, пустые нетронутые поля прошлого шаблона заменяются новыми
export function fieldsForSecretTemplate(
  fields: Field[],
  prev: SecretTemplate | null,
  next: SecretTemplate
): Field[] {
  const prevNames = new Set(prev?.fields.map(([n]) => n) ?? [])
  const kept = fields.filter((f) => f.value.trim() || !prevNames.has(f.name))
  const names = new Set(kept.map((f) => f.name.trim().toLowerCase()))
  return [
    ...kept,
    ...next.fields
      .filter(([n]) => !names.has(n.toLowerCase()))
      .map(([n, h]) => newSecretField(n, h))
  ]
}
