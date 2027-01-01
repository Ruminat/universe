import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode
} from 'react'
import Fold from '../components/Fold'
import {
  contentReader,
  currentContentSummary,
  invalidateContentSummary,
  type ContentSummary
} from '../lib/content-cache'
import type {
  BillingContent,
  CatalogContent,
  MedicineContent,
  NamingContent,
  PoliticsContent
} from '../lib/content-types'
import type { ContentKind } from '../lib/content-validation'
import type { PhrasebookCache } from '../widgets/travel/Phrasebook'
import type { MedicineView } from './Medicine'
import type { TravelYearsFilter } from './SpaceTravel'

export type SpaceWidgetKey =
  | 'documents'
  | 'billing'
  | 'travel'
  | 'phrasebook'
  | 'medicine'
  | 'catalog'
  | 'politics'
  | 'naming'

const LazyDocuments = lazy(() => import('./SpacePageDocuments'))
const LazyBilling = lazy(() => import('../widgets/Billing'))
const LazyTravel = lazy(() =>
  import('./SpaceTravel').then(({ SpaceTravel }) => ({ default: SpaceTravel }))
)
const LazyPhrasebook = lazy(() => import('../widgets/travel/Phrasebook'))
const LazyMedicine = lazy(() => import('./Medicine'))
const LazyCatalog = lazy(() => import('./Catalog'))
const LazyPolitics = lazy(() => import('../widgets/Politics'))
const LazyNaming = lazy(() => import('../widgets/Naming'))

function ContentReadySignal({ token }: { token?: unknown }) {
  useLayoutEffect(() => {
    document.dispatchEvent(new Event('universe:content-ready'))
  }, [token])
  return null
}

type LoadState<T> =
  | { status: 'pending' }
  | { status: 'error' }
  | { status: 'loaded'; data: T | null }

function SectionWidget<T>({
  kind,
  summary,
  loadingText,
  errorText,
  emptyText,
  render
}: {
  kind: ContentKind
  summary: ContentSummary | undefined
  loadingText: string
  errorText: string
  emptyText: string
  render: (data: T) => ReactNode
}) {
  const count = summary?.[kind]?.count ?? 0
  const [state, setState] = useState<LoadState<T>>({ status: 'pending' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!summary || !count) return
    const controller = new AbortController()
    const { signal } = controller
    void contentReader(summary, signal)
      .section<T>(kind)
      .then((data) => {
        if (!signal.aborted) setState({ status: 'loaded', data })
      })
      .catch(() => {
        if (!signal.aborted) setState({ status: 'error' })
      })
    return () => controller.abort()
  }, [attempt, count, kind, summary])

  if (!summary || !count) return <p className='meta'>{emptyText}</p>
  if (state.status === 'pending')
    return <output className='meta'>{loadingText}</output>
  if (state.status === 'error') {
    return (
      <div className='space-action-row'>
        <output className='meta'>{errorText}</output>
        <button
          className='chip'
          type='button'
          onClick={() => {
            setState({ status: 'pending' })
            setAttempt((value) => value + 1)
          }}
        >
          Повторить
        </button>
      </div>
    )
  }
  if (!state.data) return <p className='meta'>{emptyText}</p>

  return (
    <Suspense fallback={<output className='meta'>{loadingText}</output>}>
      {render(state.data)}
      <ContentReadySignal token={state.data} />
    </Suspense>
  )
}

function CatalogWidget({
  summary,
  groupIds
}: {
  summary: ContentSummary | undefined
  groupIds: string[] | undefined
}) {
  const count = summary?.catalog?.count ?? 0
  const [state, setState] = useState<LoadState<CatalogContent[]>>({
    status: 'pending'
  })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!summary || !count) return
    const controller = new AbortController()
    const { signal } = controller
    void contentReader(summary, signal)
      .list<CatalogContent>('catalog')
      .then((data) => {
        if (!signal.aborted) setState({ status: 'loaded', data })
      })
      .catch(() => {
        if (!signal.aborted) setState({ status: 'error' })
      })
    return () => controller.abort()
  }, [attempt, count, summary])

  if (!summary || !count) return <p className='meta'>Каталог пока пуст.</p>
  if (state.status === 'pending')
    return <output className='meta'>Загружаем каталог…</output>
  if (state.status === 'error') {
    return (
      <div className='space-action-row'>
        <output className='meta'>Не удалось загрузить каталог.</output>
        <button
          className='chip'
          type='button'
          onClick={() => {
            setState({ status: 'pending' })
            setAttempt((value) => value + 1)
          }}
        >
          Повторить
        </button>
      </div>
    )
  }
  const items = state.data ?? []
  const filtered = groupIds?.length
    ? items.filter((group) => groupIds.includes(group.id))
    : items
  if (!filtered.length)
    return <p className='meta'>В этом разделе каталога пока нет записей.</p>

  return (
    <Suspense fallback={<output className='meta'>Загружаем каталог…</output>}>
      <LazyCatalog catalog={filtered} />
      <ContentReadySignal token={filtered} />
    </Suspense>
  )
}

function PhrasebookWidget({
  title,
  summary,
  foldId
}: {
  title?: string | undefined
  summary: ContentSummary | undefined
  foldId: string
}) {
  const [refreshed, setRefreshed] = useState<{
    base: ContentSummary | undefined
    value: ContentSummary
  }>()
  const activeSummary =
    refreshed && refreshed.base === summary ? refreshed.value : summary

  const [cache] = useState<PhrasebookCache>(() => {
    const store: PhrasebookCache = {
      rememberBook(book) {
        store.book = book
      }
    }
    return store
  })

  const refreshSummary = useCallback(
    async (signal: AbortSignal, maxAge?: number) => {
      signal.throwIfAborted()
      if (maxAge === undefined) invalidateContentSummary()
      const fresh = await currentContentSummary(signal, maxAge)
      signal.throwIfAborted()
      if (fresh) setRefreshed({ base: summary, value: fresh })
      return fresh
    },
    [summary]
  )

  useLayoutEffect(() => {
    document.dispatchEvent(new Event('universe:content-ready'))
  }, [activeSummary])

  if (
    !activeSummary ||
    (!activeSummary.supportsPhrasebook && !activeSummary.phrasebook?.count)
  ) {
    return <p className='meta'>Разговорник пока пуст.</p>
  }

  return (
    <div className='widget-phrasebook widget-scope'>
      <Fold
        id={foldId}
        title={title ?? 'Разговорник'}
        color='teal'
        summary='Слова и произношение'
      >
        <Suspense
          fallback={<output className='meta'>Открываем разговорник…</output>}
        >
          <LazyPhrasebook
            key={activeSummary.phrasebook?.count ? 'book' : 'empty'}
            summary={activeSummary}
            refreshSummary={refreshSummary}
            cache={cache}
          />
          <ContentReadySignal token={activeSummary.phrasebook?.version} />
        </Suspense>
      </Fold>
    </div>
  )
}

function parseShowYears(value: unknown): TravelYearsFilter {
  if (value === 'upcoming' || value === 'past') return value
  return 'all'
}

function parseMedicineView(value: unknown): MedicineView {
  if (value === 'timeline' || value === 'topics' || value === 'reference')
    return value
  return 'full'
}

function parseStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const list = value.filter((item): item is string => typeof item === 'string')
  return list.length ? list : undefined
}

export function SpaceWidget({
  widget,
  title,
  props,
  summary,
  pageId,
  blockId
}: {
  widget: SpaceWidgetKey
  title?: string
  props?: Record<string, unknown>
  summary: ContentSummary | undefined
  pageId: string
  blockId?: string
}) {
  switch (widget) {
    case 'documents': {
      if (!summary?.document?.count)
        return <p className='meta'>Пока нет документов.</p>
      const id =
        blockId ??
        (typeof props?.id === 'string' && props.id ? props.id : 'files')
      return (
        <Suspense
          fallback={<output className='meta'>Загружаем документы…</output>}
        >
          <LazyDocuments
            id={id}
            title={title ?? 'Документы'}
            summary={summary}
          />
        </Suspense>
      )
    }
    case 'billing':
      return (
        <SectionWidget<BillingContent>
          kind='billing'
          summary={summary}
          loadingText='Загружаем реквизиты…'
          errorText='Не удалось загрузить реквизиты.'
          emptyText='Реквизиты пока не заполнены.'
          render={(data) => <LazyBilling data={data} />}
        />
      )
    case 'travel': {
      if (!summary?.trip?.count)
        return <p className='meta'>Поездок пока нет.</p>
      return (
        <Suspense
          fallback={<output className='meta'>Загружаем поездки…</output>}
        >
          <LazyTravel
            summary={summary}
            showYears={parseShowYears(props?.showYears)}
            pageId={pageId}
          />
        </Suspense>
      )
    }
    case 'phrasebook':
      return (
        <PhrasebookWidget
          title={title}
          summary={summary}
          foldId={blockId ?? 'phrasebook'}
        />
      )
    case 'medicine':
      return (
        <SectionWidget<MedicineContent>
          kind='medicine'
          summary={summary}
          loadingText='Загружаем медицинскую карту…'
          errorText='Не удалось загрузить медицинскую карту.'
          emptyText='Медицинских записей пока нет.'
          render={(data) => (
            <LazyMedicine data={data} view={parseMedicineView(props?.view)} />
          )}
        />
      )
    case 'catalog':
      return (
        <CatalogWidget
          summary={summary}
          groupIds={parseStringList(props?.groupIds)}
        />
      )
    case 'politics':
      return (
        <SectionWidget<PoliticsContent>
          kind='politics'
          summary={summary}
          loadingText='Загружаем заметку…'
          errorText='Не удалось загрузить политические взгляды.'
          emptyText='Записей пока нет.'
          render={(data) => <LazyPolitics data={data} />}
        />
      )
    case 'naming':
      return (
        <SectionWidget<NamingContent>
          kind='naming'
          summary={summary}
          loadingText='Загружаем правила именования…'
          errorText='Не удалось загрузить правила именования.'
          emptyText='Правила именования пока не заполнены.'
          render={(data) => <LazyNaming data={data} />}
        />
      )
  }
}
