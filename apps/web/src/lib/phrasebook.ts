export type PhrasebookLanguage = {
  id: string
  tag: string
  direction: 'ltr' | 'rtl'
  label: string
}
export type PhraseVariant = {
  id: string
  languageId: string
  text: string
  pronunciation: string
  register?: 'polite' | 'neutral' | 'casual'
  usageNote?: string
}
export type BookPhrase = {
  id: string
  meaning: string
  categoryId: string
  context?: string
  variants: PhraseVariant[]
}
export type Phrasebook = {
  baseLanguageTag: string
  languages: PhrasebookLanguage[]
  categories: { id: string; title: string }[]
  phrases: BookPhrase[]
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function strings(value: Record<string, unknown>, keys: string[]) {
  return keys.every((key) => typeof value[key] === 'string')
}
export function isPhrasebook(value: unknown): value is Phrasebook {
  if (!object(value) || typeof value.baseLanguageTag !== 'string') return false
  return (
    Array.isArray(value.languages) &&
    value.languages.every(
      (l) =>
        object(l) &&
        strings(l, ['id', 'label', 'tag']) &&
        (l.direction === 'ltr' || l.direction === 'rtl')
    ) &&
    Array.isArray(value.categories) &&
    value.categories.every((c) => object(c) && strings(c, ['id', 'title'])) &&
    Array.isArray(value.phrases) &&
    value.phrases.every(
      (p) =>
        object(p) &&
        strings(p, ['id', 'meaning', 'categoryId']) &&
        (p.context === undefined || typeof p.context === 'string') &&
        Array.isArray(p.variants) &&
        p.variants.every(
          (v) =>
            object(v) &&
            strings(v, ['id', 'text', 'languageId', 'pronunciation']) &&
            (v.usageNote === undefined || typeof v.usageNote === 'string') &&
            (v.register === undefined ||
              v.register === 'polite' ||
              v.register === 'casual' ||
              v.register === 'neutral')
        )
    )
  )
}
function searchKey(text: string, tag?: string) {
  // Case-fold first so dotted/dotless Turkish I stay distinct.
  let normalized = text.normalize('NFKC')
  try {
    normalized = tag
      ? normalized.toLocaleLowerCase(tag)
      : normalized.toLowerCase()
  } catch {
    normalized = normalized.toLowerCase()
  }
  return normalized
    .replace(/(\p{Script=Cyrillic})\u0301/gu, '$1')
    .normalize('NFC')
}

export function phraseResults(
  book: Phrasebook,
  language: PhrasebookLanguage,
  query: string
) {
  const q = query.trim()
  const matches = (text: string, lang?: string) =>
    searchKey(text, lang).includes(searchKey(q, lang))
  return book.phrases.flatMap((phrase) => {
    const variants = phrase.variants.filter((v) => v.languageId === language.id)
    const shown = variants.filter(
      (v) =>
        !q ||
        matches(phrase.meaning, book.baseLanguageTag) ||
        matches(v.text, language.tag) ||
        matches(v.pronunciation)
    )
    if (!shown.length) return []
    return [{ phrase, variants, shown: q ? shown : shown.slice(0, 1) }]
  })
}
