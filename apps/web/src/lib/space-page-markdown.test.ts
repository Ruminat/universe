import { expect, it } from 'vitest'
import { parseSpaceMarkdown } from './space-page-markdown'

it('keeps existing fold keys and puts group introductions outside cards', () => {
  const source = [
    'Вступление',
    '# Справочник',
    'Можно открыть любой раздел.',
    '## Контакты',
    '### Почта',
    'Письма',
    '## Адреса',
    '# Архив',
    '## Контакты',
    '# Примечания',
    'Послесловие'
  ].join('\n')
  const page = parseSpaceMarkdown('home', source)
  const ungrouped = parseSpaceMarkdown('home', source.replace(/^# .+$/gm, ''))
  expect(page.intro).toBe('Вступление')
  expect(page.sections.map(({ id }) => id)).toEqual(
    ungrouped.sections.map(({ id }) => id)
  )
  const [first, second, third] = page.sections
  expect(first?.group).toEqual({
    firstId: first?.id,
    markdown: '# Справочник\nМожно открыть любой раздел.'
  })
  expect(first?.subsections).toEqual(ungrouped.sections[0]?.subsections)
  expect(second?.group).toEqual(first?.group)
  expect(second?.lead).toBe('')
  expect(third?.group).toEqual({ firstId: third?.id, markdown: '# Архив' })
  expect(page.outro).toBe('# Примечания\nПослесловие')
})

it('leaves ordinary articles and headings inside code blocks intact', () => {
  const article = 'Пример\n\n# Список\n\n~~~md\n## Код\n# Текст\n~~~'
  expect(parseSpaceMarkdown('home', article)).toEqual({
    intro: article,
    sections: []
  })
  const sample = '~~~md\n# Образец\n## Комментарий\n~~~'
  const { sections } = parseSpaceMarkdown('home', '## Справка\n' + sample)
  expect(sections).toHaveLength(1)
  expect(sections[0]?.lead).toBe(sample)
  expect(sections[0]?.group).toBeUndefined()
})
