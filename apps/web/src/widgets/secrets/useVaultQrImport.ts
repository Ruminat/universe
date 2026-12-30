import { useEffect, type RefObject } from 'react'
import { showToast } from '../../lib/toast'
import { fingerprint } from '../../lib/vault'
import { isDeviceKey, setDeviceKey } from '../../lib/vault-device'
import { type Card, matchingKey } from '../../lib/vault-setup'

export function useVaultQrImport(
  cards: Card[] | undefined,
  root: RefObject<HTMLDivElement | null>
) {
  useEffect(() => {
    if (!cards) return
    const list = cards
    let active = true
    async function importQR() {
      if (!location.hash.startsWith('#vault-key=')) return
      const key = location.hash.slice('#vault-key='.length)
      history.replaceState(null, '', location.pathname + location.search)
      if (!isDeviceKey(key)) {
        showToast('Это не похоже на ключ устройства', { tone: 'error' })
        return
      }
      const dk = await fingerprint(key)
      if (!active) return
      const match =
        list.find((c) => c.dk === dk && c.kind === 'device') ??
        list.find((c) => c.dk === dk)
      if (!match) {
        showToast(
          list.some((c) => c.dk)
            ? 'Это ключ другого сейфа'
            : 'В этом аккаунте ещё нет сейфа для этого ключа.',
          { tone: 'error' }
        )
        return
      }
      const alreadyStored = await matchingKey(dk)
      if (!active) return
      await setDeviceKey(key, dk)
      if (!active) return
      showToast('Ключ сохранён на этом устройстве')
      const fold = root.current?.parentElement?.querySelector<HTMLElement>(
        `[data-fold="${match.id}"]`
      )
      if (!alreadyStored) {
        if (fold?.dataset.open !== 'true')
          fold?.querySelector<HTMLButtonElement>('.fold-head')?.click()
        fold?.scrollIntoView({ block: 'start' })
      }
      window.dispatchEvent(
        new CustomEvent('universe:vault-key', { detail: dk })
      )
    }
    const read = () =>
      void importQR().catch(() =>
        showToast('Не удалось сохранить ключ устройства', { tone: 'error' })
      )
    read()
    window.addEventListener('hashchange', read)
    return () => {
      active = false
      window.removeEventListener('hashchange', read)
    }
  }, [cards, root])
}
