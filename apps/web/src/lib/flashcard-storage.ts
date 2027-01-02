import { verifiedAccountStorageKey } from './private-api'

const namespace = 'universe:flashcards:v1'
export const flashcardUndoReceiptPrefix = 'undo-receipt:'

export function reviewScope() {
  const key = verifiedAccountStorageKey(namespace)
  return key === namespace ? undefined : key
}

export function hasPendingReviews(scope: string) {
  try {
    return Object.keys(localStorage).some(
      (key) =>
        (key.startsWith(scope + ':review:') ||
          key.startsWith(scope + ':review2:')) &&
        !localStorage.getItem(key)?.startsWith(flashcardUndoReceiptPrefix)
    )
  } catch {
    return false
  }
}

export type StudyMode = 'plan' | 'review' | 'practice'

export function readStudyMode(): StudyMode {
  const scope = reviewScope()
  try {
    const mode = scope && localStorage.getItem(scope + ':mode')
    if (mode === 'review' || mode === 'practice') return mode
  } catch {
    // The selection still works in memory when storage is unavailable.
  }
  return 'plan'
}

export function saveStudyMode(mode: StudyMode) {
  const scope = reviewScope()
  if (!scope) return
  try {
    localStorage.setItem(scope + ':mode', mode)
  } catch {}
}
