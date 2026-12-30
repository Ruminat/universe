import { describe, expect, it } from 'vitest'
import { marks, norm, rowHref, rows, search, type Entry } from './search'

function entry(title: string, href: string, item = false): Entry {
  return {
    title,
    href,
    item,
    page: 'General',
    path: ['Документы'],
    summary: '',
    text: '',
    hay: norm(title)
  }
}

describe('поиск', () => {
  it('ищет без учёта регистра и различия е/ё, требует все слова запроса', () => {
    const results = [
      entry('Перелёт в Токио', '/travel/#find=trip'),
      entry('Перелёт в Казань', '/travel/#find=other')
    ]
    expect(search(results, 'ПЕРЕЛЕТ токио')).toEqual([results[0]])
    expect(search(results, '   ')).toEqual([])
  })

  it('сохраняет ссылки обычных результатов и строки «ещё»', () => {
    const entries = Array.from({ length: 5 }, (_, i) =>
      entry(`Документ ${i}`, `/medicine/#find=docs/${i}`, true)
    )
    const results = rows(entries)
    expect(results.map(rowHref)).toEqual([
      '/medicine/#find=docs/0',
      '/medicine/#find=docs/1',
      '/medicine/#find=docs/2',
      '/medicine/#find=docs'
    ])
    expect(results.at(-1)).toMatchObject({ more: true, n: 2 })
  })

  it('подсвечивает все совпадения и сохраняет исходный текст, включая HTML', () => {
    const text = '<b>Ёж</b> и ёж'
    const parts = marks(text, 'еж')
    expect(parts.map((part) => part.s).join('')).toBe(text)
    expect(parts.filter((part) => part.hit).map((part) => part.s)).toEqual([
      'Ёж',
      'ёж'
    ])
    expect(marks('', 'еж')).toEqual([])
  })
})
