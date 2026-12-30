// Черновик секрета: что считается изменением и какие ошибки показать перед сохранением.
import type { Field } from '../../lib/vault'

// Перевод строки в конце значения почти всегда случайный — иначе он попадёт и в копирование.
// Пробелы не трогаем: пароль может ими заканчиваться.
export const tidySecretValue = (v: string) => v.replace(/[\r\n]+$/, '')

export const filledSecretFields = (fields: Field[]) =>
  fields.filter((f) => f.value.trim())

// Изменением считается только то, что сохранится: пустые поля шаблона — не изменение
export function secretSnapshot(
  name: string,
  value: string,
  filled: Field[],
  group: string
) {
  return JSON.stringify([
    name.trim(),
    tidySecretValue(value),
    filled.map((f) => [f.name.trim(), tidySecretValue(f.value), !!f.hidden]),
    group
  ])
}

export function secretDraftErrors({
  name,
  value,
  isPhone,
  phone,
  filled
}: {
  name: string
  value: string
  isPhone: boolean
  phone: unknown
  filled: Field[]
}) {
  return {
    name: !name.trim() ? 'Нужно название' : '',
    value:
      isPhone && !phone
        ? 'Введи полный номер с + и кодом страны'
        : !value.trim() && !filled.length
          ? 'Заполни значение или хотя бы одно поле'
          : '',
    field: (f: Field) =>
      f.value.trim() && !f.name.trim() ? 'Нужно название поля' : ''
  }
}
