import { describe, expect, it } from 'vitest'
import { buildSpaceImportPrompt, parseSpaceImport } from './space-import'

describe('parseSpaceImport', () => {
  it('enforces the 120-character title limit matching the API', () => {
    const okTitle = 'a'.repeat(120)
    const ok = parseSpaceImport(
      JSON.stringify({ pages: [{ id: 'ok', title: okTitle }] })
    )
    expect(ok.ok).toBe(true)

    const tooLong = parseSpaceImport(
      JSON.stringify({ pages: [{ id: 'long', title: 'a'.repeat(121) }] })
    )
    expect(tooLong.ok).toBe(false)
  })

  it('rejects duplicate IDs in sections and pages', () => {
    const dupPages = parseSpaceImport(
      JSON.stringify({
        pages: [
          { id: 'notes', title: 'One' },
          { id: 'notes', title: 'Two' }
        ]
      })
    )
    expect(dupPages.ok).toBe(false)

    const dupSections = parseSpaceImport(
      JSON.stringify({
        sections: [
          { id: 'life', title: 'One' },
          { id: 'life', title: 'Two' }
        ]
      })
    )
    expect(dupSections.ok).toBe(false)
  })

  it('rejects conflicting save and delete operations', () => {
    const pageConflict = parseSpaceImport(
      JSON.stringify({
        pages: [{ id: 'travel', title: 'Travel' }],
        deletePages: ['travel']
      })
    )
    expect(pageConflict.ok).toBe(false)

    const sectionConflict = parseSpaceImport(
      JSON.stringify({
        sections: [{ id: 'life', title: 'Life' }],
        deleteSections: ['life']
      })
    )
    expect(sectionConflict.ok).toBe(false)

    const danglingSection = parseSpaceImport(
      JSON.stringify({
        pages: [{ id: 'home', sectionId: 'life', title: 'Home' }],
        deleteSections: ['life']
      })
    )
    expect(danglingSection.ok).toBe(false)
  })

  it('validates page icon and includes icon field in import prompt', () => {
    const valid = parseSpaceImport(
      JSON.stringify({
        pages: [{ id: 'recipes', title: 'Рецепты', icon: 'cooking-pot' }]
      })
    )
    expect(valid).toMatchObject({
      ok: true,
      plan: {
        pages: [{ id: 'recipes', title: 'Рецепты', icon: 'cooking-pot' }]
      }
    })

    const reset = parseSpaceImport(
      JSON.stringify({
        pages: [{ id: 'recipes', title: 'Рецепты', icon: '' }]
      })
    )
    expect(reset).toMatchObject({
      ok: true,
      plan: { pages: [{ id: 'recipes', title: 'Рецепты', icon: '' }] }
    })

    const invalid = parseSpaceImport(
      JSON.stringify({
        pages: [{ id: 'recipes', title: 'Рецепты', icon: 'Bad Icon!' }]
      })
    )
    expect(invalid.ok).toBe(false)

    const prompt = buildSpaceImportPrompt({
      sections: [],
      pages: [{ id: 'recipes', title: 'Рецепты', icon: 'cooking-pot' }]
    })
    expect(prompt).toContain('"icon"?: "phosphor-name"')
    expect(prompt).toContain('"icon": "house"')
    expect(prompt).toContain('"icon": "cooking-pot"')
  })
})
