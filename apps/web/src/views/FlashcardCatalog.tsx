import { useEffect, useId, useRef, useState } from 'react'
import { requestPrivate } from '../lib/private-api'
import { showToast } from '../lib/toast'
import { ExampleText, IllustrationView, type Card } from './FlashcardContent'
import {
  FlashcardDeleteButton,
  FlashcardDeleteDialog,
  isFlashcardDeleteKey
} from './FlashcardDelete'
import './FlashcardCatalog.css'

type CatalogPage = { items: Card[]; nextAfter?: number }

async function readPage(
  deck: string,
  search: string,
  after: number | undefined,
  signal: AbortSignal
) {
  const query = new URLSearchParams()
  if (deck) query.set('deck', deck)
  if (search) query.set('q', search)
  if (after !== undefined) query.set('after', String(after))
  const response = await requestPrivate(
    `/api/v1/flashcards${query.size ? `?${query}` : ''}`,
    { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) }
  )
  return (await response.json()) as CatalogPage
}

function CardDetails({
  card,
  group,
  showDeck,
  onDelete
}: {
  card: Card
  group: string
  showDeck: boolean
  onDelete: () => void
}) {
  const { id, deck, front, back, image, pronunciation, hint, examples, note } =
    card
  const [opened, setOpened] = useState(false)
  return (
    <details
      className='flashcard-catalog-card'
      name={group}
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true)
      }}
    >
      <summary>
        <span className='flashcard-catalog-front' dir='auto'>
          {front}
        </span>
        <span className='flashcard-catalog-preview' dir='auto'>
          {back}
        </span>
        {showDeck && (
          <span className='flashcard-catalog-deck' dir='auto'>
            {deck}
          </span>
        )}
      </summary>
      {opened && (
        <div className='flashcard-catalog-sides' tabIndex={-1}>
          <FlashcardDeleteButton onClick={onDelete} />
          {pronunciation && (
            <p className='flashcard-catalog-pronunciation' dir='auto'>
              {pronunciation}
            </p>
          )}
          {image && image.side !== 'back' && (
            <IllustrationView id={id} image={image} />
          )}
          {hint && (
            <div className='flashcard-catalog-hint'>
              <h3>Подсказка</h3>
              <p dir='auto'>{hint}</p>
            </div>
          )}
          <div className='flashcard-catalog-answer'>
            <h3>Ответ</h3>
            <p className='flashcard-catalog-back' dir='auto'>
              {back}
            </p>
            {image?.side === 'back' && (
              <IllustrationView id={id} image={image} />
            )}
            {examples && examples.length > 0 && (
              <ul
                className='flashcard-examples'
                aria-label='Примеры предложений'
              >
                {examples.map((example, index) => (
                  <li key={index}>
                    <p dir='auto'>
                      <ExampleText {...example} />
                    </p>
                    {example.translation && (
                      <p dir='auto'>{example.translation}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {note && (
              <p className='flashcard-note' dir='auto'>
                {note}
              </p>
            )}
          </div>
        </div>
      )}
    </details>
  )
}

type CatalogResult = {
  items: Card[]
  nextAfter: number | undefined
  status: 'loading' | 'ready' | 'error'
  firstNew?: number | undefined
}

function CatalogResults({
  deck,
  search,
  trackDelete
}: {
  deck: string
  search: string
  trackDelete: (deletion: Promise<Response>) => void
}) {
  const group = useId()
  const [request, setRequest] = useState<{
    after?: number | undefined
    immediate?: boolean
  }>({})
  const [result, setResult] = useState<CatalogResult>({
    items: [],
    nextAfter: undefined,
    status: 'loading'
  })
  const status = useRef<HTMLOutputElement>(null)
  const firstNew = useRef<HTMLLIElement>(null)
  const focusedAction = useRef<HTMLButtonElement | null>(null)
  const advanceAfterDelete = useRef(false)
  const [deleting, setDeleting] = useState<Card>()
  const list = useRef<HTMLUListElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(
      () => {
        void readPage(deck, search, request.after, controller.signal)
          .then((page) => {
            if (controller.signal.aborted) return
            setResult((previous) => ({
              status: 'ready',
              items: [...previous.items, ...page.items],
              nextAfter: page.nextAfter,
              firstNew: page.items[0]?.id
            }))
          })
          .catch(() => {
            if (!controller.signal.aborted) {
              setResult((previous) => ({ ...previous, status: 'error' }))
            }
          })
      },
      search && !request.immediate ? 200 : 0
    )

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [deck, search, request])

  useEffect(() => {
    if (result.status === 'loading') return
    const button = focusedAction.current
    focusedAction.current = null
    if (result.status !== 'ready') return
    const advance = advanceAfterDelete.current
    advanceAfterDelete.current = false
    const focused = document.activeElement
    const canAdvance = advance && focused === status.current
    const usedButton =
      button &&
      (focused === button || (!button.isConnected && focused === document.body))
    if (!canAdvance && !usedButton) return
    const details = firstNew.current?.querySelector('details')
    if (advance && details) details.open = true
    const target = details?.querySelector('summary') ?? status.current
    target?.focus()
  }, [result.status])

  const { items, nextAfter } = result
  const busy = result.status === 'loading'
  const failed = result.status === 'error'

  useEffect(() => {
    const controller = new AbortController()
    list.current?.addEventListener(
      'keydown',
      (event) => {
        if (event.defaultPrevented || !isFlashcardDeleteKey(event)) return
        if (!(event.target instanceof Element)) return
        const row = event.target
          .closest('details[open]')
          ?.closest('li[data-card-id]')
        if (!row) return
        const card = items.find(
          (item) => String(item.id) === row.getAttribute('data-card-id')
        )
        if (!card) return
        event.preventDefault()
        if (!event.repeat) setDeleting(card)
      },
      { signal: controller.signal }
    )
    return () => controller.abort()
  }, [items])

  function deleted(card: Card) {
    const index = items.findIndex((item) => item.id === card.id)
    const next = list.current?.children[index + 1]
    const loadNext = !next && nextAfter !== undefined
    const fallback = loadNext ? undefined : list.current?.children[index - 1]
    const details = (next ?? fallback)?.querySelector('details')
    if (details) details.open = true
    const target = details?.querySelector('summary') ?? status.current
    target?.focus()
    setResult((current) => ({
      ...current,
      items: current.items.filter((item) => item.id !== card.id)
    }))
    setDeleting(undefined)
    showToast('Карточка удалена')
    if (loadNext) {
      advanceAfterDelete.current = true
      if (!busy) loadMore()
    }
  }

  function loadMore() {
    setResult((current) => ({ ...current, status: 'loading' }))
    setRequest({ after: nextAfter, immediate: true })
  }

  return (
    <div className='flashcard-catalog-results'>
      <output className='flashcard-catalog-status' tabIndex={-1} ref={status}>
        {items.length > 0 && (
          <>
            {nextAfter !== undefined
              ? 'Загружено карточек'
              : search
                ? 'Найдено карточек'
                : 'Карточек в списке'}{' '}
            {items.length}
            {(busy || failed) && <br />}
          </>
        )}
        {busy &&
          (items.length
            ? 'Загружаем следующие карточки…'
            : 'Загружаем карточки…')}
        {failed &&
          (items.length
            ? 'Не удалось загрузить следующие карточки.'
            : 'Не удалось загрузить карточки.')}
        {result.status === 'ready' &&
          !items.length &&
          (nextAfter !== undefined
            ? 'Есть ещё карточки.'
            : search
              ? 'По запросу ничего не найдено.'
              : 'Карточек пока нет.')}
      </output>
      {items.length > 0 && (
        <ul
          ref={list}
          className='flashcard-catalog-list'
          aria-label='Карточки'
          aria-busy={busy}
        >
          {items.map((card) => (
            <li
              key={card.id}
              data-card-id={card.id}
              ref={card.id === result.firstNew ? firstNew : undefined}
            >
              <CardDetails
                card={card}
                group={group}
                showDeck={!deck}
                onDelete={() => setDeleting(card)}
              />
            </li>
          ))}
        </ul>
      )}
      {deleting && (
        <FlashcardDeleteDialog
          card={deleting}
          onClose={() => setDeleting(undefined)}
          trackDelete={trackDelete}
          onDeleted={() => deleted(deleting)}
        />
      )}
      {(nextAfter !== undefined || failed || (busy && request.immediate)) && (
        <button
          type='button'
          className='flashcard-catalog-more'
          aria-disabled={busy}
          onClick={(event) => {
            if (busy) return
            const button = event.currentTarget
            if (document.activeElement === button)
              focusedAction.current = button
            loadMore()
          }}
        >
          {failed || nextAfter === undefined
            ? 'Повторить загрузку'
            : 'Показать ещё'}
        </button>
      )}
    </div>
  )
}

export function FlashcardCatalog({
  decks,
  deck,
  onDeckChange,
  onBack,
  trackDelete
}: {
  decks: readonly { deck: string }[]
  deck: string
  onDeckChange: (deck: string) => void
  onBack: () => void
  trackDelete: (deletion: Promise<Response>) => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [input, setInput] = useState('')
  const search = input.trim()

  useEffect(() => heading.current?.focus({ preventScroll: true }), [])

  return (
    <div className='flashcard-catalog'>
      <div className='study-session-title'>
        <button
          type='button'
          className='study-quiet study-back'
          aria-label='К колодам'
          title='К колодам'
          onClick={onBack}
        >
          <svg viewBox='0 0 24 24' aria-hidden='true'>
            <path d='M20 12H4m7-7-7 7 7 7' />
          </svg>
        </button>
        <h2 ref={heading} tabIndex={-1}>
          Все карточки
        </h2>
      </div>
      <div className='flashcard-catalog-filters'>
        <label>
          Поиск
          <input
            className='input'
            type='search'
            aria-label='Поиск по вопросу и ответу'
            placeholder='Текст карточки'
            maxLength={1000}
            value={input}
            onChange={(event) => setInput(event.target.value)}
          />
        </label>
        {(decks.length > 0 || deck) && (
          <label>
            Колода
            <select
              className='input'
              value={deck}
              onChange={(event) => onDeckChange(event.target.value)}
            >
              <option value=''>Все колоды</option>
              {decks.map(({ deck }) => (
                <option key={deck} value={deck}>
                  {deck}
                </option>
              ))}
              {deck && !decks.some((item) => item.deck === deck) && (
                <option value={deck}>{deck}</option>
              )}
            </select>
          </label>
        )}
      </div>
      <CatalogResults
        key={JSON.stringify([deck, search])}
        deck={deck}
        search={search}
        trackDelete={trackDelete}
      />
    </div>
  )
}
