import {
  Component,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react'
import {
  Button,
  Menu,
  MenuItem,
  MenuTrigger,
  Popover
} from 'react-aria-components'
import { recordFoldState } from '../../lib/fold-state'
import { requestPrivate } from '../../lib/private-api'
import { showToast } from '../../lib/toast'
import { pruneVaults } from '../../lib/vault-cache'
import { migrateLegacyDeviceKey } from '../../lib/vault-device'
import {
  cardEndpoint,
  cardsForPage,
  type Card,
  type CardPageScope,
  type VaultAppearance,
  vaultDefaults
} from '../../lib/vault-setup'
import { CardLoading } from '../../views/content-layout'
import NoteCard from './NoteCard'
import VaultCard from './VaultCard'
import { useVaultQrImport } from './useVaultQrImport'
import { Icon } from './ui'
import './cards.css'

export async function prepareCardList(
  cards: Card[],
  signal: AbortSignal,
  requestedAt: number
) {
  signal.throwIfAborted()
  void pruneVaults(
    cards.filter((c) => c.kind !== 'markdown').map(cardEndpoint),
    requestedAt
  ).catch(() => {})
  for (const card of cards) {
    signal.throwIfAborted()
    if (card.kind === 'pin' && card.dk) await migrateLegacyDeviceKey(card.dk)
  }
  signal.throwIfAborted()
  return cards
}

export default function Cards({
  initialCards,
  pageScope,
  onCardsPresent
}: {
  initialCards: Card[] | undefined
  pageScope?: CardPageScope | undefined
  onCardsPresent?: ((present: boolean) => void) | undefined
}) {
  const [cards, setCards] = useState(initialCards)
  const [draft, setDraft] = useState<Card>()
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState(!initialCards)
  const root = useRef<HTMLDivElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)

  useEffect(() => {
    if (cards) onCardsPresent?.(cards.length > 0)
  }, [cards, onCardsPresent])

  useEffect(() => {
    if (!retry) return
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      const requestedAt = performance.timeOrigin + performance.now()
      const response = await requestPrivate('/api/v1/cards', {
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)])
      })
      const list = (await response.json()) as Card[]
      setCards(await prepareCardList(list, signal, requestedAt))
    }
    void load().catch(() => {
      if (!signal.aborted) setFailed(true)
    })
    return () => controller.abort()
  }, [retry])

  const retryList = useCallback(() => {
    setFailed(false)
    setRetry(retry + 1)
  }, [retry])
  useEffect(() => {
    if (!failed) return
    window.addEventListener('online', retryList, { once: true })
    return () => window.removeEventListener('online', retryList)
  }, [failed, retryList])

  useVaultQrImport(cards, root)

  function closeDraft() {
    returnFocus.current = true
    setDraft(undefined)
  }
  useEffect(() => {
    if (draft || !returnFocus.current) return
    returnFocus.current = false
    addRef.current?.focus()
  }, [draft])

  if (failed)
    return (
      <p role='alert'>
        Не удалось загрузить карточки.{' '}
        <button type='button' onClick={retryList}>
          Повторить
        </button>
      </p>
    )
  if (!cards) return <CardLoading label='Загружаем карточки' />
  function add(kind: Card['kind']) {
    const id = crypto.randomUUID().replaceAll('-', '')
    setDraft({
      kind,
      id,
      ...(pageScope?.pageId ? { pageId: pageScope.pageId } : {})
    })
  }
  const defaults = vaultDefaults(cards)
  const visible = cardsForPage(cards, pageScope)
  return (
    <>
      {[...visible, ...(draft ? [draft] : [])].map((card) => {
        const isDraft = card === draft
        function saved(
          dk?: string,
          separateKey?: boolean,
          separatePin?: boolean,
          appearance?: VaultAppearance
        ) {
          const metadata = dk
            ? {
                dk,
                separateKey: separateKey ?? false,
                separatePin: separatePin ?? false
              }
            : {}
          if (!isDraft) {
            if (dk)
              setCards((prev) =>
                prev?.map((c) =>
                  c.id === card.id
                    ? {
                        ...c,
                        dk,
                        separatePin: separatePin ?? c.separatePin ?? false
                      }
                    : c
                )
              )
            return
          }
          setCards((prev) => [
            ...(prev ?? []),
            { ...card, ...metadata, ...appearance }
          ])
          setDraft(undefined)
          if (dk) recordFoldState({ [card.id]: true })
        }
        function removed() {
          setCards((prev) => prev?.filter((item) => item.id !== card.id))
          showToast(
            card.kind === 'markdown' ? 'Заметка удалена' : 'Сейф удалён'
          )
          requestAnimationFrame(() => addRef.current?.focus())
        }
        return (
          <CardBoundary key={card.id}>
            {card.kind === 'markdown' ? (
              <NoteCard
                card={card}
                endpoint={cardEndpoint(card)}
                draft={isDraft}
                saved={(appearance) =>
                  saved(undefined, undefined, undefined, appearance)
                }
                appearanceSaved={(appearance) => {
                  setCards((prev) =>
                    prev?.map((item) =>
                      item.id === card.id
                        ? {
                            ...item,
                            name: appearance.name ?? '',
                            icon: appearance.icon ?? '',
                            color: appearance.color ?? ''
                          }
                        : item
                    )
                  )
                }}
                cancel={closeDraft}
                removed={removed}
                savedCopy={(id) => {
                  setCards((prev) =>
                    prev?.map((item) =>
                      item.id === card.id ? { ...card, id } : item
                    )
                  )
                  showToast('Копия заметки сохранена')
                }}
              />
            ) : (
              <VaultCard
                card={card}
                draft={isDraft}
                expected={isDraft ? defaults.dk : card.dk}
                pinSource={
                  isDraft && card.kind === 'pin'
                    ? defaults.pinSource
                    : undefined
                }
                saved={saved}
                appearanceSaved={(appearance) => {
                  setCards((prev) =>
                    prev?.map((item) =>
                      item.id === card.id
                        ? {
                            ...item,
                            name: appearance.name ?? '',
                            icon: appearance.icon ?? '',
                            color: appearance.color ?? ''
                          }
                        : item
                    )
                  )
                }}
                cancel={closeDraft}
                removed={removed}
              />
            )}
          </CardBoundary>
        )
      })}
      <div className='vs' ref={root}>
        {!draft && (
          <MenuTrigger>
            <Button
              ref={addRef}
              aria-label='Добавить карточку'
              className='add-card'
            >
              <Icon name='plus' />
            </Button>
            <Popover className='vs-pop' placement='bottom'>
              <Menu
                className='vs-menu'
                aria-label='Тип карточки'
                onAction={(key) => add(key as Card['kind'])}
              >
                <MenuItem id='markdown'>Markdown-заметка</MenuItem>
                <MenuItem id='pin'>
                  <Icon name='lock' />
                  Секреты с ПИН-кодом
                </MenuItem>
                <MenuItem id='device'>
                  <Icon name='unlock' />
                  Секреты без ПИН-кода
                </MenuItem>
              </Menu>
            </Popover>
          </MenuTrigger>
        )}
      </div>
    </>
  )
}

class CardBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    if (this.state.failed)
      return (
        <p role='alert'>
          Не удалось открыть карточку.{' '}
          <button type='button' onClick={() => location.reload()}>
            Обновить страницу
          </button>
        </p>
      )
    return this.props.children
  }
}
