import { useCallback, useSyncExternalStore } from 'react'
import {
  CARD_APPEARANCE_CHANGED,
  cardAppearanceStorageKey,
  readCardAppearance,
  type CardAppearance
} from '../lib/card-appearance'

export function useCardAppearance(id: string): CardAppearance | undefined {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const onChanged = (event: Event) => {
        const detail = (
          event as CustomEvent<{
            id: string
            value: CardAppearance | undefined
          }>
        ).detail
        if (detail?.id === id) onStoreChange()
      }
      const onStorage = (event: StorageEvent) => {
        const key = cardAppearanceStorageKey()
        if (event.key === null || (key && event.key === key)) onStoreChange()
      }
      document.addEventListener(CARD_APPEARANCE_CHANGED, onChanged)
      window.addEventListener('storage', onStorage)
      return () => {
        document.removeEventListener(CARD_APPEARANCE_CHANGED, onChanged)
        window.removeEventListener('storage', onStorage)
      }
    },
    [id]
  )

  return useSyncExternalStore(
    subscribe,
    () => readCardAppearance(id),
    () => undefined
  )
}
