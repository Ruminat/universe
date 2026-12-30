import { useEffect, useRef, useState } from 'react'
import { contentReader, type ContentSummary } from '../../lib/content-cache'
import {
  phraseResults,
  type Phrasebook as Book,
  type PhrasebookLanguage,
  type BookPhrase,
  type PhraseVariant
} from '../../lib/phrasebook'
import {
  languageSelection,
  type LanguageSelection,
  type PhrasebookPreferenceCache
} from '../../lib/phrasebook-preference'
import { PrivateAPIError } from '../../lib/private-api'
import './Phrasebook.css'

const labels = ['Слово', 'Перевод', 'Произношение']
const registers = {
  neutral: 'Нейтрально',
  casual: 'Разговорное',
  polite: 'Вежливо'
}
function Fields({
  variant,
  phrase,
  language,
  base
}: {
  variant: PhraseVariant
  phrase: BookPhrase
  language: PhrasebookLanguage
  base: string
}) {
  return (
    <span className='phrase-fields'>
      {[
        { text: variant.text, lang: language.tag, dir: language.direction },
        { text: phrase.meaning, lang: base, dir: 'auto' },
        { text: variant.pronunciation, lang: '', dir: 'auto' }
      ].map(({ text, lang, dir }, i) => (
        <span key={labels[i]}>
          <span className='phrase-field-label'>{labels[i]}</span>
          <bdi lang={lang} dir={dir}>
            {text}
          </bdi>
        </span>
      ))}
    </span>
  )
}
function Notes({ variant, base }: { variant: PhraseVariant; base: string }) {
  return variant.register || variant.usageNote ? (
    <span className='phrase-note'>
      {variant.register && registers[variant.register]}{' '}
      {variant.usageNote && <bdi lang={base}>{variant.usageNote}</bdi>}
    </span>
  ) : null
}
function Phrases({
  book,
  language
}: {
  book: Book
  language: PhrasebookLanguage
}) {
  const [query, setQuery] = useState('')
  const results = phraseResults(book, language, query)
  return (
    <>
      <input
        className='input'
        type='search'
        dir='auto'
        aria-label='Поиск по разговорнику'
        placeholder='Найти слово, перевод или произношение'
        value={query}
        data-transient-layout={query.trim() ? '' : undefined}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!results.length && (
        <output>
          {query.trim() ? 'Совпадений нет' : 'Для этого языка пока нет фраз'}
        </output>
      )}
      {book.categories.map((category) => {
        const rows = results.filter((r) => r.phrase.categoryId === category.id)
        if (!rows.length) return null
        return (
          <section key={category.id} className='phrase-category'>
            <h3 lang={book.baseLanguageTag} dir='auto'>
              {category.title}
            </h3>
            <div className='phrase-headings' aria-hidden='true'>
              {labels.map((l) => (
                <span key={l}>{l}</span>
              ))}
            </div>
            {rows.map(({ phrase, variants, shown }) => {
              const fields = (v: PhraseVariant) => (
                <Fields
                  variant={v}
                  phrase={phrase}
                  language={language}
                  base={book.baseLanguageTag}
                />
              )
              const more = variants.filter((v) => !shown.includes(v))
              if (
                !more.length &&
                !phrase.context &&
                !shown.some((v) => v.register || v.usageNote)
              ) {
                return (
                  <div className='phrase-row' key={phrase.id}>
                    {shown.map((v) => (
                      <div key={v.id}>{fields(v)}</div>
                    ))}
                  </div>
                )
              }
              return (
                <details className='phrase-row' key={phrase.id}>
                  <summary>
                    {shown.map((v) => (
                      <span className='phrase-shown' key={v.id}>
                        {fields(v)}
                        <span className='phrase-shown-note'>
                          <Notes variant={v} base={book.baseLanguageTag} />
                        </span>
                      </span>
                    ))}
                  </summary>
                  {phrase.context && (
                    <p lang={book.baseLanguageTag} dir='auto'>
                      {phrase.context}
                    </p>
                  )}
                  {more.map((v) => (
                    <div key={v.id}>
                      {fields(v)}
                      <Notes variant={v} base={book.baseLanguageTag} />
                    </div>
                  ))}
                </details>
              )
            })}
          </section>
        )
      })}
    </>
  )
}
type VersionedBook = { version: string; book: Book }
const refreshInterval = 60_000

export type PhrasebookCache = PhrasebookPreferenceCache & {
  book?: VersionedBook
  rememberBook: (book: VersionedBook) => void
}

type PhrasebookProps = {
  summary: ContentSummary
  refreshSummary: (
    signal: AbortSignal,
    maxAge?: number
  ) => Promise<ContentSummary | undefined>
  cache: PhrasebookCache
}

export default function Phrasebook({
  summary,
  refreshSummary,
  cache
}: PhrasebookProps) {
  const host = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const fold = host.current!.closest<HTMLElement>('[data-fold]')!
    const update = () => setOpen(fold.dataset.open === 'true')
    const observer = new MutationObserver(update)
    observer.observe(fold, { attributes: true, attributeFilter: ['data-open'] })
    update()
    return () => observer.disconnect()
  }, [])
  const version = summary.phrasebook?.items[0]?.version
  const snapshot = useRef(summary)
  useEffect(() => {
    snapshot.current = summary
  }, [summary])
  const [loaded, setLoaded] = useState<VersionedBook | null>(() =>
    cache.book?.version === version ? (cache.book ?? null) : null
  )
  const [attempt, setAttempt] = useState(0)
  const [summaryFailed, setSummaryFailed] = useState(false)
  const [failure, setFailure] = useState<{
    version: string
    attempt: number
    missing: string | null
  }>()
  const [selection, setSelection] = useState<LanguageSelection>(() => ({
    id: cache.preference?.languageId ?? null,
    ready: !!cache.preference,
    error: ''
  }))
  const controller = useRef<ReturnType<typeof languageSelection> | undefined>(
    undefined
  )
  useEffect(() => {
    const life = new AbortController()
    const select = languageSelection(
      life.signal,
      setSelection,
      async (signal, requireFresh) => {
        await refreshSummary(signal, requireFresh ? undefined : refreshInterval)
      },
      cache
    )
    controller.current = select
    return () => {
      life.abort()
      controller.current = undefined
    }
  }, [refreshSummary, cache])

  useEffect(() => {
    if (!open) return
    const life = new AbortController()
    function refresh(maxAge: number, refreshPreference: boolean) {
      if (!navigator.onLine) return
      const signal = AbortSignal.any([life.signal, AbortSignal.timeout(12000)])
      void refreshSummary(signal, maxAge).then(
        () => {
          if (!life.signal.aborted) setSummaryFailed(false)
        },
        () => {
          if (!life.signal.aborted) setSummaryFailed(true)
        }
      )
      if (refreshPreference) controller.current?.refresh()
    }
    refresh(
      refreshInterval,
      Date.now() - (cache.preferenceReadAt ?? 0) >= refreshInterval
    )
    const refreshVisible = () => {
      if (document.visibilityState === 'visible') refresh(0, true)
    }
    document.addEventListener('visibilitychange', refreshVisible, {
      signal: life.signal
    })
    window.addEventListener('online', () => refresh(refreshInterval, true), {
      signal: life.signal
    })
    const timer = window.setInterval(refreshVisible, refreshInterval)
    return () => {
      life.abort()
      clearInterval(timer)
    }
  }, [open, attempt, refreshSummary, cache])

  const book = loaded?.book
  const language =
    selection.id === null
      ? book?.languages[0]
      : book?.languages.find((l) => l.id === selection.id)
  const current = !!loaded && loaded.version === version
  const missing = current && selection.ready && !language ? selection.id : null
  useEffect(() => {
    if (!open || !version || (current && !missing)) return
    const requestedVersion = version
    const life = new AbortController()
    const signal = AbortSignal.any([life.signal, AbortSignal.timeout(12000)])
    async function read() {
      let source = snapshot.current
      if (missing) {
        // The stored body and preference disagree. Reconcile both and bypass IndexedDB once.
        controller.current?.refresh()
        const fresh = await refreshSummary(signal)
        if (fresh?.phrasebook?.items[0]?.version !== version || !fresh) return
        source = fresh
      }
      const next = await contentReader(source, signal, {
        reloadBodies: !!missing || attempt > 0
      }).section<Book>('phrasebook')
      signal.throwIfAborted()
      if (!next || (missing && !next.languages.some((l) => l.id === missing)))
        throw Error('Inconsistent phrasebook')
      const loadedBook = { version: requestedVersion, book: next }
      cache.rememberBook(loadedBook)
      setLoaded(loadedBook)
    }
    void read().catch((error: unknown) => {
      if (life.signal.aborted) return
      setFailure({ version, attempt, missing })
      if (error instanceof PrivateAPIError && error.status === 409)
        void refreshSummary(signal).catch(() => {})
    })
    return () => life.abort()
  }, [open, version, current, missing, attempt, refreshSummary, cache])

  const failed =
    failure?.version === version &&
    failure?.attempt === attempt &&
    failure?.missing === missing &&
    (!current || !!missing)
  const retry = () => {
    setAttempt((a) => a + 1)
    controller.current?.retry()
  }
  return (
    <div className='phrasebook' ref={host}>
      {!version ? (
        <p>Разговорник пока пуст</p>
      ) : book && selection.ready && language ? (
        <>
          <fieldset
            className='chips phrase-languages'
            aria-label='Язык разговорника'
            aria-busy={!!selection.saving}
          >
            {book.languages.map((l) => (
              <button
                key={l.id}
                className='chip'
                type='button'
                aria-pressed={l.id === language.id}
                onClick={() => controller.current?.choose(l.id)}
              >
                <bdi lang={book.baseLanguageTag}>{l.label}</bdi>
              </button>
            ))}
          </fieldset>
          {selection.saving && (
            <output className='phrase-selection-status'>
              Сохраняем выбор языка…
            </output>
          )}
          <Phrases book={book} language={language} />
        </>
      ) : current && selection.ready && selection.id === null ? (
        <p>Разговорник пока пуст</p>
      ) : !failed && !selection.error ? (
        <output className='phrase-skeleton' aria-label='Открываем разговорник'>
          <i />
          <i />
          <i />
        </output>
      ) : null}
      {failed && (
        <p role='alert'>
          {missing
            ? 'Не удалось согласовать книгу и выбранный язык.'
            : book
              ? 'Не удалось обновить разговорник.'
              : 'Не удалось загрузить разговорник.'}{' '}
          <button className='chip' onClick={retry}>
            Повторить
          </button>
        </p>
      )}
      {selection.error && (
        <p role='alert'>
          {selection.error}{' '}
          <button className='chip' onClick={() => controller.current?.retry()}>
            Повторить
          </button>
        </p>
      )}
      {summaryFailed && !failed && !selection.error && (
        <p role='alert'>
          Не удалось проверить обновления разговорника.{' '}
          <button className='chip' onClick={retry}>
            Повторить
          </button>
        </p>
      )}
    </div>
  )
}
