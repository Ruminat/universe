import { useEffect, type RefObject } from 'react'
import type * as V from '../../lib/vault'
import type { VaultView } from './vault-views'

interface VaultCardLiveHandlers {
  checkExpiry: () => void
  lock: () => void
  start: () => Promise<void>
  requiredFingerprint: () => string | undefined
  focusView: () => void
  isOpen: () => boolean
}

export function useVaultCardEvents({
  fold,
  live,
  activeAt,
  session,
  unlockingRef,
  viewRef
}: {
  fold: HTMLElement | null
  live: RefObject<VaultCardLiveHandlers>
  activeAt: RefObject<number>
  session: RefObject<V.Session | null>
  unlockingRef: RefObject<boolean>
  viewRef: RefObject<VaultView>
}) {
  useEffect(() => {
    if (!fold) return
    const touch = () => {
      activeAt.current = Date.now()
    }
    const kinds = [
      'pointermove',
      'pointerdown',
      'keydown',
      'wheel',
      'touchstart',
      'scroll',
      'focusin'
    ]
    for (const t of kinds)
      window.addEventListener(t, touch, { passive: true, capture: true })
    // Таймеры в фоновой вкладке засыпают — проверяем по часам, когда вкладка снова видна
    const comeBack = () => {
      live.current.checkExpiry()
      if (!document.hidden) touch()
    }
    document.addEventListener('visibilitychange', comeBack)
    window.addEventListener('focus', comeBack)
    const online = () => {
      if (viewRef.current === 'error' && live.current.isOpen())
        void live.current.start()
    }
    window.addEventListener('online', online)
    const imported = (event: Event) => {
      if (
        event instanceof CustomEvent &&
        typeof event.detail === 'string' &&
        event.detail === live.current.requiredFingerprint() &&
        !session.current &&
        live.current.isOpen() &&
        (viewRef.current === 'import' || viewRef.current === 'loading')
      )
        void live.current.start()
    }
    window.addEventListener('universe:vault-key', imported)
    // Свернул карточку — секреты скрываются
    const mo = new MutationObserver(() => {
      if (live.current.isOpen()) void live.current.start()
      else if (session.current || unlockingRef.current) live.current.lock()
    })
    mo.observe(fold, { attributes: true, attributeFilter: ['data-open'] })
    return () => {
      for (const t of kinds)
        window.removeEventListener(t, touch, { capture: true })
      document.removeEventListener('visibilitychange', comeBack)
      window.removeEventListener('focus', comeBack)
      window.removeEventListener('online', online)
      window.removeEventListener('universe:vault-key', imported)
      mo.disconnect()
    }
  }, [fold, live, activeAt, session, unlockingRef, viewRef])
}
