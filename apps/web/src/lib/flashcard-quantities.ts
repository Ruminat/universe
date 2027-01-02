const number = new Intl.NumberFormat('ru-RU')
const plural = new Intl.PluralRules('ru-RU')

function quantity(
  value: number,
  labels: { one: string; few: string; many: string }
) {
  const category = plural.select(value)
  const label =
    category === 'one' || category === 'few' ? labels[category] : labels.many
  return `${number.format(value)} ${label}`
}

export function dayCount(value: number) {
  return quantity(value, { one: 'день', few: 'дня', many: 'дней' })
}

export function answerCount(value: number) {
  return quantity(value, { one: 'ответ', few: 'ответа', many: 'ответов' })
}

export function cardCount(value: number) {
  return quantity(value, {
    one: 'карточка',
    few: 'карточки',
    many: 'карточек'
  })
}

export function distinctCards(value: number) {
  return quantity(value, {
    one: 'разная карточка',
    few: 'разные карточки',
    many: 'разных карточек'
  })
}
