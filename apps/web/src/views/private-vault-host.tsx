import { createRoot } from 'react-dom/client'
import {
  invalidateContentSummary,
  lastConfirmedContentSummary
} from '../lib/content-cache'
import { requestPrivate } from '../lib/private-api'
import type { Card, CardPageScope } from '../lib/vault-setup'
import type PrivateCards from '../widgets/secrets/Cards'
import { CardLoading } from './content-layout'

type VaultLoad = {
  fetching: boolean
  controller: AbortController
  ready: Promise<{
    Cards: typeof PrivateCards
    cards: Card[] | undefined
  }>
}

export function createPrivateVaultHost(container: HTMLElement) {
  const vault = document.createElement('div')
  vault.hidden = true
  vault.dataset.privateVault = ''
  container.append(vault)

  let vaultRoot: ReturnType<typeof createRoot> | undefined
  let vaultLoad: VaultLoad | undefined
  let vaultRevealed = false
  let loaded:
    { Cards: typeof PrivateCards; cards: Card[] | undefined } | undefined
  let currentScope: CardPageScope | undefined
  let hasAnyCards: boolean | undefined

  function renderLoaded() {
    if (!vaultRoot || !loaded) return
    const { Cards, cards } = loaded
    vaultRoot.render(
      <Cards
        initialCards={cards}
        pageScope={currentScope}
        onCardsPresent={(present) => {
          hasAnyCards = present
        }}
      />
    )
  }

  function reset() {
    vaultRoot?.unmount()
    vaultRoot = undefined
    vaultLoad?.controller.abort()
    vaultLoad = undefined
    vaultRevealed = false
    loaded = undefined
    hasAnyCards = undefined
    vault.hidden = true
  }

  function setPageScope(scope: CardPageScope) {
    currentScope = scope
    if (vaultRevealed && loaded) renderLoaded()
  }

  function startLoad(fetchCards: boolean, waitFor?: Promise<unknown>) {
    if (vaultLoad) {
      if (vaultLoad.fetching === fetchCards || vaultRevealed) return
      reset()
    }
    const controller = new AbortController()
    const requestedAt = performance.timeOrigin + performance.now()
    const component = import('../widgets/secrets/Cards')
    const ready = fetchCards
      ? Promise.all([
          component,
          requestPrivate('/api/v1/cards', {
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(10_000)
            ])
          })
            .then((response) => response.json() as Promise<Card[]>)
            .catch(() => undefined)
        ]).then(async ([{ default: Cards, prepareCardList }, cards]) => {
          if (cards)
            await prepareCardList(cards, controller.signal, requestedAt)
          return { Cards, cards }
        })
      : component.then(({ default: Cards }) => ({
          Cards,
          cards: [] as Card[]
        }))
    // The section may still be loading when the private cards are ready.
    void ready.catch(() => {})
    const load: VaultLoad = { fetching: fetchCards, controller, ready }
    vaultLoad = load
    vaultRoot = createRoot(vault)
    if (fetchCards) {
      vaultRoot.render(<CardLoading label='Загружаем карточки' />)
      void Promise.resolve(waitFor).then(() => {
        if (vaultLoad === load) vault.hidden = false
      })
    }
  }

  function reveal(scope?: CardPageScope) {
    if (scope) currentScope = scope
    if (!vaultRoot || !vaultLoad || vaultRevealed) {
      if (vaultRevealed && loaded && scope) renderLoaded()
      return
    }
    const { ready } = vaultLoad
    const root = vaultRoot
    vault.hidden = false
    vaultRevealed = true
    void ready
      .then((result) => {
        if (root !== vaultRoot) return
        loaded = result
        renderLoaded()
      })
      .catch(() => {
        if (root !== vaultRoot) return
        root.render(
          <p role='alert'>
            Не удалось открыть карточки.{' '}
            <button type='button' onClick={() => location.reload()}>
              Обновить страницу
            </button>
          </p>
        )
      })
  }

  function syncSummaryBeforeUnmount() {
    if (
      vaultRevealed &&
      hasAnyCards !== undefined &&
      hasAnyCards !== Boolean(lastConfirmedContentSummary()?.hasPrivateCards)
    )
      invalidateContentSummary()
  }

  function remove() {
    reset()
    vault.remove()
  }

  return {
    isStarted: () => vaultLoad !== undefined,
    setPageScope,
    startLoad,
    reveal,
    reset,
    syncSummaryBeforeUnmount,
    remove
  }
}
