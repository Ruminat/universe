import { describe, expect, test } from 'vitest'
import {
  buildFlashcardPrompt,
  formatFlashcardCount,
  formatFlashcardImportNotice,
  MAX_FLASHCARD_IMPORT,
  parseFlashcardImport
} from './flashcard-import'

describe('buildFlashcardPrompt', () => {
  test('includes strict JSON instructions and optional existing decks', () => {
    const plain = buildFlashcardPrompt()
    expect(plain).toContain('один блок кода с меткой json')
    expect(plain).toContain('```json\n[')
    expect(plain).toContain('"deck"')
    expect(plain).toContain('"front"')
    expect(plain).toContain('"back"')
    expect(plain).not.toContain('Существующие колоды пользователя')

    const withDecks = buildFlashcardPrompt(['Испанский, A1', '  ', 'История'])
    expect(withDecks).toContain('["Испанский, A1","История"]')
  })
})

describe('parseFlashcardImport', () => {
  test('parses a JSON array, strips code fences and unknown fields', () => {
    const raw = [
      '```json',
      JSON.stringify([
        {
          deck: ' Испанский ',
          front: ' el gato ',
          back: ' кот ',
          accent: 'teal',
          pronunciation: ' эль гато ',
          hint: ' животное ',
          examples: [
            {
              text: 'El gato duerme.',
              highlight: 'gato',
              translation: 'Кот спит.'
            }
          ],
          note: ' Мужской род ',
          extraIgnored: 'ignored'
        }
      ]),
      '```'
    ].join('\n')

    expect(parseFlashcardImport(raw)).toEqual({
      ok: true,
      decks: ['Испанский'],
      cards: [
        {
          deck: 'Испанский',
          front: 'el gato',
          back: 'кот',
          accent: 'teal',
          pronunciation: 'эль гато',
          hint: 'животное',
          examples: [
            {
              text: 'El gato duerme.',
              highlight: 'gato',
              translation: 'Кот спит.'
            }
          ],
          note: 'Мужской род'
        }
      ]
    })
  })

  test('accepts an object with a cards array', () => {
    const result = parseFlashcardImport(
      JSON.stringify({
        cards: [
          { deck: 'Deck A', front: 'Q1', back: 'A1' },
          { deck: 'Deck B', front: 'Q2', back: 'A2' }
        ]
      })
    )
    expect(result).toEqual({
      ok: true,
      decks: ['Deck A', 'Deck B'],
      cards: [
        { deck: 'Deck A', front: 'Q1', back: 'A1' },
        { deck: 'Deck B', front: 'Q2', back: 'A2' }
      ]
    })
  })

  test('rejects invalid JSON, empty arrays, and oversized batches', () => {
    expect(parseFlashcardImport('   ').ok).toBe(false)
    expect(parseFlashcardImport('not json').ok).toBe(false)
    expect(parseFlashcardImport('{"deck":"D"}').ok).toBe(false)
    expect(parseFlashcardImport('[]').ok).toBe(false)

    const tooMany = Array.from(
      { length: MAX_FLASHCARD_IMPORT + 1 },
      (_, i) => ({
        deck: 'D',
        front: `Q${i}`,
        back: `A${i}`
      })
    )
    const overLimit = parseFlashcardImport(JSON.stringify(tooMany))
    expect(overLimit.ok).toBe(false)
  })

  test('validates required fields, accents, byte limits, and example highlights', () => {
    expect(
      parseFlashcardImport(
        JSON.stringify([{ deck: '', front: 'Q', back: 'A' }])
      ).ok
    ).toBe(false)
    expect(
      parseFlashcardImport(
        JSON.stringify([{ deck: 'D', front: 'Q', back: 'A', accent: 'red' }])
      ).ok
    ).toBe(false)
    expect(
      parseFlashcardImport(
        JSON.stringify([{ deck: 'я'.repeat(81), front: 'Q', back: 'A' }])
      ).ok
    ).toBe(false)
    expect(
      parseFlashcardImport(
        JSON.stringify([
          {
            deck: 'D',
            front: 'Q',
            back: 'A',
            examples: [{ text: 'Hello world', highlight: 'missing' }]
          }
        ])
      ).ok
    ).toBe(false)
  })
})

describe('formatFlashcardImportNotice', () => {
  test('formats Russian counts and duplicate summaries', () => {
    expect(formatFlashcardCount(1)).toBe('1 карточка')
    expect(formatFlashcardCount(3)).toBe('3 карточки')
    expect(formatFlashcardCount(5)).toBe('5 карточек')
    expect(formatFlashcardCount(11)).toBe('11 карточек')
    expect(formatFlashcardCount(21)).toBe('21 карточка')

    expect(formatFlashcardImportNotice({ created: 0, skipped: 2 })).toBe(
      'Все карточки из списка уже есть в колодах.'
    )
    expect(formatFlashcardImportNotice({ created: 1, skipped: 0 })).toBe(
      'Добавлена 1 карточка.'
    )
    expect(formatFlashcardImportNotice({ created: 4, skipped: 1 })).toBe(
      'Добавлены 4 карточки, пропущено 1 дубликат.'
    )
    expect(formatFlashcardImportNotice({ created: 5, skipped: 2 })).toBe(
      'Добавлено 5 карточек, пропущено 2 дубликата.'
    )
  })
})
