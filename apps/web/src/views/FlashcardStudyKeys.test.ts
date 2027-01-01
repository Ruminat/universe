import { describe, expect, it } from 'vitest'
import {
  isFlashcardHintKey,
  isFlashcardUndoKey,
  type FlashcardShortcutEvent
} from './FlashcardStudyKeys'

function key(
  partial: Partial<FlashcardShortcutEvent> &
    Pick<FlashcardShortcutEvent, 'code'>
): FlashcardShortcutEvent {
  return {
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...partial
  }
}

describe('flashcard study shortcuts', () => {
  it('treats Ctrl+Z and Cmd+Z as undo on any layout', () => {
    expect(isFlashcardUndoKey(key({ code: 'KeyZ', ctrlKey: true }))).toBe(true)
    expect(isFlashcardUndoKey(key({ code: 'KeyZ', metaKey: true }))).toBe(true)
  })

  it('ignores undo with extra modifiers or another key', () => {
    expect(
      isFlashcardUndoKey(key({ code: 'KeyZ', ctrlKey: true, shiftKey: true }))
    ).toBe(false)
    expect(
      isFlashcardUndoKey(key({ code: 'KeyZ', metaKey: true, altKey: true }))
    ).toBe(false)
    expect(isFlashcardUndoKey(key({ code: 'KeyZ' }))).toBe(false)
    expect(isFlashcardUndoKey(key({ code: 'KeyH', ctrlKey: true }))).toBe(false)
  })

  it('treats the physical H key as the hint shortcut', () => {
    expect(isFlashcardHintKey(key({ code: 'KeyH' }))).toBe(true)
    expect(isFlashcardHintKey(key({ code: 'KeyH', ctrlKey: true }))).toBe(false)
    expect(isFlashcardHintKey(key({ code: 'KeyH', shiftKey: true }))).toBe(
      false
    )
    expect(isFlashcardHintKey(key({ code: 'KeyZ' }))).toBe(false)
  })
})
