import { expect, test } from 'vitest'
import { phraseResults, type Phrasebook } from './phrasebook'

test('exact tones and voiced kana stay distinct; pronunciation search ignores Cyrillic stress', () => {
  const language = {
    id: 'target',
    label: 'Target',
    tag: 'zh-Hans',
    direction: 'ltr'
  } as const
  const variants = [
    ['妈', 'mā'],
    ['马', 'mǎ'],
    ['バス', 'bus'],
    ['パス', 'pass'],
    ['Merhaba', 'Мерха́ба']
  ]
  const book: Phrasebook = {
    baseLanguageTag: 'ru',
    languages: [language],
    categories: [{ id: 'all', title: 'Все' }],
    phrases: variants.map(([text, pronunciation], i) => ({
      id: String(i),
      categoryId: 'all',
      meaning: 'Пример',
      variants: [
        {
          id: 'v',
          languageId: 'target',
          text: text!,
          pronunciation: pronunciation!
        }
      ]
    }))
  }
  const words = (q: string) =>
    phraseResults(book, language, q).flatMap((r) => r.shown.map((v) => v.text))
  expect(words('mā')).toEqual(['妈'])
  expect(words('ma\u030c')).toEqual(['马'])
  expect(words('バス')).toEqual(['バス'])
  expect(words('мерхаба')).toEqual(['Merhaba'])
})
