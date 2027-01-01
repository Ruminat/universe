import { describe, expect, it } from 'vitest'
import { pendingChangesLabel } from './sync-status'

describe('pendingChangesLabel', () => {
  it('склоняет количество несохранённых изменений', () => {
    expect(pendingChangesLabel(0)).toBe('')
    expect(pendingChangesLabel(1)).toBe('1 несохранённое изменение')
    expect(pendingChangesLabel(2)).toBe('2 несохранённых изменения')
    expect(pendingChangesLabel(5)).toBe('5 несохранённых изменений')
    expect(pendingChangesLabel(11)).toBe('11 несохранённых изменений')
    expect(pendingChangesLabel(21)).toBe('21 несохранённое изменение')
    expect(pendingChangesLabel(22)).toBe('22 несохранённых изменения')
  })
})
