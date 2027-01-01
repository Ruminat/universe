import { describe, expect, it } from 'vitest'
import { search } from '../lib/search'
import { spacePageFallbackEntry } from './space-page-index'

describe('индекс Space-страницы', () => {
  it('оставляет запасную запись на корень страницы без якоря карточки', () => {
    const page = spacePageFallbackEntry(
      '/p/guide/',
      'Справочник',
      'Справочник',
      'Коротко о странице',
      'Вводный абзац вне карточек'
    )
    expect(page.href).toBe('/p/guide/')
    expect(page.item).toBe(false)
    expect(page.path).toEqual([])
    expect(search([page], 'справочник')).toEqual([page])
    expect(search([page], 'вводный абзац')).toEqual([page])
    expect(search([page], 'коротко')).toEqual([page])
  })

  it('не подменяет ссылки карточек и пунктов запасной записью', () => {
    const page = spacePageFallbackEntry(
      '/',
      'Главная',
      'Главная',
      '',
      'Вступление'
    )
    const card = {
      ...page,
      href: '/#find=page%3Ahome%3Aspisok',
      path: [],
      title: 'Список',
      text: 'Пункт альфа',
      hay: 'список пункт альфа'
    }
    const item = {
      ...card,
      href: '/#find=page%3Ahome%3Aspisok/0',
      path: ['Список'],
      title: 'Пункт альфа',
      item: true,
      hay: 'пункт альфа'
    }
    expect(
      search([page, card, item], 'пункт альфа').map((e) => e.href)
    ).toEqual(['/#find=page%3Ahome%3Aspisok/0', '/#find=page%3Ahome%3Aspisok'])
    expect(search([page, card, item], 'вступление').map((e) => e.href)).toEqual(
      ['/']
    )
  })
})
