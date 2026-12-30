import { useEffect, useLayoutEffect, useState } from 'react'
import Fold from '../components/Fold'
import { contentReader, type ContentSummary } from '../lib/content-cache'
import type { DocumentContent } from '../lib/document-tree'
import Files from '../widgets/Files'
import { documentsAppearance } from '../widgets/document-appearance'
import './SpacePageDocuments.css'

type DocumentsState =
  | { status: 'pending' | 'error' }
  | { status: 'loaded'; documents: DocumentContent[] }

export default function SpacePageDocuments({
  id,
  title,
  summary
}: {
  id: string
  title: string
  summary: ContentSummary
}) {
  const [state, setState] = useState<DocumentsState>({ status: 'pending' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller

    void contentReader(summary, signal)
      .list<DocumentContent>('document')
      .then((documents) => {
        if (!signal.aborted) setState({ status: 'loaded', documents })
      })
      .catch(() => {
        if (signal.aborted) return
        setState({ status: 'error' })
      })

    return () => controller.abort()
  }, [attempt, summary])

  useLayoutEffect(() => {
    if (state.status === 'loaded')
      document.dispatchEvent(new Event('universe:content-ready'))
  }, [state])

  if (state.status === 'loaded' && state.documents.length)
    return <Files documents={state.documents} id={id} title={title} />

  return (
    <Fold id={id} title={title} {...documentsAppearance}>
      {state.status === 'pending' ? (
        <output className='meta'>Загружаем документы…</output>
      ) : state.status === 'error' ? (
        <>
          <output className='meta'>Не удалось загрузить документы.</output>
          <button
            className='space-action-secondary'
            type='button'
            onClick={() => {
              setState({ status: 'pending' })
              setAttempt((value) => value + 1)
            }}
          >
            Повторить
          </button>
        </>
      ) : (
        <p className='meta'>Пока нет документов.</p>
      )}
    </Fold>
  )
}
