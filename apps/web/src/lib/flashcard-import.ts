export const MAX_FLASHCARD_IMPORT = 100
const MAX_FLASHCARD_IMPORT_BODY_BYTES = 256 * 1024

const ACCENTS = new Set(['orange', 'teal', 'blue', 'purple', 'yellow'])
const utf8 = new TextEncoder()

export type FlashcardImportAccent =
  'orange' | 'teal' | 'blue' | 'purple' | 'yellow'

export type FlashcardImportExample = {
  text: string
  highlight?: string
  translation?: string
}

export type FlashcardImportCard = {
  deck: string
  front: string
  back: string
  accent?: FlashcardImportAccent
  pronunciation?: string
  hint?: string
  examples?: FlashcardImportExample[]
  note?: string
}

export type FlashcardImportResult = {
  created: number
  skipped: number
}

export type FlashcardImportParseResult =
  | { ok: true; cards: FlashcardImportCard[]; decks: string[] }
  | { ok: false; error: string }

function byteLength(value: string) {
  return utf8.encode(value).length
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stripCodeFence(raw: string) {
  const trimmed = raw.trim()
  const match = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed)
  return match ? match[1]!.trim() : trimmed
}

function readOptionalString(
  record: Record<string, unknown>,
  key: string,
  maxBytes: number,
  prefix: string
): { ok: true; value?: string } | { ok: false; error: string } {
  const raw = record[key]
  if (raw === undefined || raw === null) return { ok: true }
  if (typeof raw !== 'string')
    return { ok: false, error: `${prefix}: поле «${key}» должно быть строкой.` }
  const value = raw.trim()
  if (!value) return { ok: true }
  if (byteLength(value) > maxBytes)
    return {
      ok: false,
      error: `${prefix}: поле «${key}» длиннее ${maxBytes} байт.`
    }
  return { ok: true, value }
}

function readRequiredString(
  record: Record<string, unknown>,
  key: string,
  label: string,
  maxBytes: number,
  prefix: string
): { ok: true; value: string } | { ok: false; error: string } {
  const raw = record[key]
  if (typeof raw !== 'string' || !raw.trim())
    return {
      ok: false,
      error: `${prefix}: не заполнено поле ${label} (${key}).`
    }
  const value = raw.trim()
  if (byteLength(value) > maxBytes)
    return {
      ok: false,
      error: `${prefix}: поле ${label} (${key}) длиннее ${maxBytes} байт.`
    }
  return { ok: true, value }
}

function parseExamples(
  raw: unknown,
  prefix: string
):
  | { ok: true; value?: FlashcardImportExample[] }
  | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true }
  if (!Array.isArray(raw))
    return {
      ok: false,
      error: `${prefix}: поле «examples» должно быть массивом.`
    }
  if (raw.length > 5)
    return { ok: false, error: `${prefix}: не больше 5 примеров в «examples».` }
  if (raw.length === 0) return { ok: true }

  const examples: FlashcardImportExample[] = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    const examplePrefix = `${prefix}, пример ${i + 1}`
    if (!isRecord(item))
      return { ok: false, error: `${examplePrefix}: ожидается объект.` }
    const text = readRequiredString(item, 'text', 'текста', 600, examplePrefix)
    if (!text.ok) return text
    const highlight = readOptionalString(item, 'highlight', 160, examplePrefix)
    if (!highlight.ok) return highlight
    if (highlight.value && !text.value.includes(highlight.value))
      return {
        ok: false,
        error: `${examplePrefix}: «highlight» должен точно входить в «text».`
      }
    const translation = readOptionalString(
      item,
      'translation',
      600,
      examplePrefix
    )
    if (!translation.ok) return translation

    const example: FlashcardImportExample = { text: text.value }
    if (highlight.value) example.highlight = highlight.value
    if (translation.value) example.translation = translation.value
    examples.push(example)
  }
  return { ok: true, value: examples }
}

function parseCard(
  raw: unknown,
  index: number
): { ok: true; card: FlashcardImportCard } | { ok: false; error: string } {
  const prefix = `Карточка ${index + 1}`
  if (!isRecord(raw))
    return { ok: false, error: `${prefix}: ожидается JSON-объект.` }

  const deck = readRequiredString(raw, 'deck', 'колоды', 160, prefix)
  if (!deck.ok) return deck
  const front = readRequiredString(raw, 'front', 'вопроса', 2000, prefix)
  if (!front.ok) return front
  const back = readRequiredString(raw, 'back', 'ответа', 4000, prefix)
  if (!back.ok) return back

  const accent = readOptionalString(raw, 'accent', 32, prefix)
  if (!accent.ok) return accent
  if (accent.value && !ACCENTS.has(accent.value))
    return {
      ok: false,
      error: `${prefix}: допустимые цвета «accent» — orange, teal, blue, purple, yellow.`
    }

  const pronunciation = readOptionalString(raw, 'pronunciation', 240, prefix)
  if (!pronunciation.ok) return pronunciation
  const hint = readOptionalString(raw, 'hint', 600, prefix)
  if (!hint.ok) return hint
  const examples = parseExamples(raw.examples, prefix)
  if (!examples.ok) return examples
  const note = readOptionalString(raw, 'note', 1200, prefix)
  if (!note.ok) return note

  const card: FlashcardImportCard = {
    deck: deck.value,
    front: front.value,
    back: back.value
  }
  if (accent.value) card.accent = accent.value as FlashcardImportAccent
  if (pronunciation.value) card.pronunciation = pronunciation.value
  if (hint.value) card.hint = hint.value
  if (examples.value) card.examples = examples.value
  if (note.value) card.note = note.value
  return { ok: true, card }
}

export function parseFlashcardImport(raw: string): FlashcardImportParseResult {
  const source = stripCodeFence(raw)
  if (!source) return { ok: false, error: 'Вставьте JSON-ответ от ИИ.' }

  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch {
    return {
      ok: false,
      error: 'Не удалось разобрать JSON. Скопируйте блок кода из ответа ИИ.'
    }
  }

  let items: unknown[]
  if (Array.isArray(parsed)) {
    items = parsed
  } else if (isRecord(parsed) && Array.isArray(parsed.cards)) {
    items = parsed.cards
  } else {
    return {
      ok: false,
      error: 'Ожидается JSON-массив карточек или объект с полем "cards".'
    }
  }

  if (items.length === 0) return { ok: false, error: 'Список карточек пуст.' }
  if (items.length > MAX_FLASHCARD_IMPORT)
    return {
      ok: false,
      error: `За один раз можно импортировать не больше ${MAX_FLASHCARD_IMPORT} карточек.`
    }

  const cards: FlashcardImportCard[] = []
  const decks = new Set<string>()
  for (let i = 0; i < items.length; i++) {
    const result = parseCard(items[i], i)
    if (!result.ok) return result
    cards.push(result.card)
    decks.add(result.card.deck)
  }

  if (byteLength(JSON.stringify({ cards })) > MAX_FLASHCARD_IMPORT_BODY_BYTES)
    return {
      ok: false,
      error: 'Ответ слишком большой. Импортируйте карточки несколькими частями.'
    }

  return { ok: true, cards, decks: [...decks] }
}

export function buildFlashcardPrompt(existingDecks: readonly string[] = []) {
  const decks = existingDecks.filter((deck) => deck.trim())
  const deckLine = decks.length
    ? `Существующие колоды пользователя (массив названий): ${JSON.stringify(decks)}.
Если пользователь указал существующую колоду или тема явно подходит к одной из них, скопируй её название в "deck" точно, включая регистр и знаки препинания. Если нужна новая колода, дай ей короткое название.\n\n`
    : ''

  return `Составь список карточек для запоминания по моей теме.
Верни один блок кода с меткой json, как в примере. Внутри блока должен быть валидный JSON-массив от 1 до ${MAX_FLASHCARD_IMPORT} объектов размером до 250 КиБ. Не добавляй комментарии и текст за пределами блока.

Формат каждого объекта:
- "deck" (обязательно, строка до 160 байт): название колоды, одинаковое для карточек одной темы.
- "front" (обязательно, строка до 2000 байт): вопрос или слово, обычный текст.
- "back" (обязательно, строка до 4000 байт): ответ или перевод, обычный текст.
- "accent" (необязательно): цвет карточки — "orange", "teal", "blue", "purple" или "yellow".
- "pronunciation" (необязательно, до 240 байт): произношение или транскрипция.
- "hint" (необязательно, до 600 байт): короткая подсказка.
- "examples" (необязательно, массив до 5 объектов): { "text": "пример", "highlight": "точная подстрока из text", "translation": "перевод" }.
- "note" (необязательно, до 1200 байт): короткая заметка или правило.

${deckLine}Пример ответа:
\`\`\`json
[
  {
    "deck": "Испанский",
    "front": "el gato",
    "back": "кот",
    "accent": "teal",
    "pronunciation": "эль га́то",
    "hint": "домашнее животное",
    "examples": [
      {
        "text": "El gato duerme en el sofá.",
        "highlight": "gato",
        "translation": "Кот спит на диване."
      }
    ],
    "note": "Существительное мужского рода."
  }
]
\`\`\`

Тема и пожелания: `
}

function pluralize(count: number, one: string, few: string, many: string) {
  const mod100 = count % 100
  const mod10 = count % 10
  if (mod100 >= 11 && mod100 <= 14) return many
  if (mod10 === 1) return one
  if (mod10 >= 2 && mod10 <= 4) return few
  return many
}

export function formatFlashcardCount(count: number) {
  return `${count} ${pluralize(count, 'карточка', 'карточки', 'карточек')}`
}

export function formatFlashcardImportNotice({
  created,
  skipped
}: FlashcardImportResult) {
  if (created === 0) return 'Все карточки из списка уже есть в колодах.'
  const added = `${pluralize(created, 'Добавлена', 'Добавлены', 'Добавлено')} ${formatFlashcardCount(created)}`
  if (skipped === 0) return `${added}.`
  return `${added}, пропущено ${skipped} ${pluralize(skipped, 'дубликат', 'дубликата', 'дубликатов')}.`
}
