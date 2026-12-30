import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import Fold from '../components/Fold'
import {
  currentContentSummary,
  invalidateContentSummary,
  type ContentSummary
} from '../lib/content-cache'
import { PrivateAPIError } from '../lib/private-api'
import type { PhrasebookCache } from '../widgets/travel/Phrasebook'

export function createPhrasebookHost(
  container: HTMLElement,
  cache: PhrasebookCache,
  signal: AbortSignal,
  onAccessDenied: () => void
) {
  let root: ReturnType<typeof createRoot> | undefined
  let currentSummary: ContentSummary | undefined
  const host = document.createElement('div')
  host.className = 'widget-phrasebook widget-scope'
  host.dataset.phrasebookHost = ''

  function renderPhrasebook(
    body: ReactNode,
    description = 'Слова и произношение'
  ) {
    const first = !root
    if (first) container.prepend(host)
    root ??= createRoot(host)
    flushSync(() =>
      root!.render(
        <Fold
          id='phrasebook'
          title='Phrasebook'
          color='teal'
          summary={description}
        >
          {body}
        </Fold>
      )
    )
    if (first) document.dispatchEvent(new Event('universe:content-ready'))
  }

  async function confirmSummary(requestSignal: AbortSignal, maxAge?: number) {
    try {
      requestSignal.throwIfAborted()
      if (maxAge === undefined) invalidateContentSummary()
      const fresh = await currentContentSummary(requestSignal, maxAge)
      requestSignal.throwIfAborted()
      show(fresh)
      return fresh
    } catch (error) {
      if (
        !requestSignal.aborted &&
        error instanceof PrivateAPIError &&
        error.status === 403
      )
        onAccessDenied()
      throw error
    }
  }

  function show(summary: ContentSummary | undefined) {
    if (!summary?.supportsPhrasebook) {
      clear()
      return
    }
    if (currentSummary === summary) return
    currentSummary = summary
    // Keep the first card in place while its body module is loading.
    if (!root)
      renderPhrasebook(
        <output className='phrase-skeleton'>Открываем разговорник.</output>
      )
    void import('../widgets/travel/Phrasebook')
      .then(({ default: Phrasebook }) => {
        if (currentSummary !== summary || signal.aborted) return
        renderPhrasebook(
          <Phrasebook
            key={summary.phrasebook?.count ? 'book' : 'empty'}
            summary={summary}
            refreshSummary={confirmSummary}
            cache={cache}
          />
        )
      })
      .catch(() => {
        if (currentSummary !== summary || signal.aborted) return
        renderPhrasebook(
          <p role='alert'>
            Не удалось загрузить разговорник.{' '}
            <button
              className='chip'
              type='button'
              onClick={() => location.reload()}
            >
              Обновить страницу
            </button>
          </p>,
          'Ошибка загрузки'
        )
      })
  }

  function clear() {
    root?.unmount()
    root = undefined
    currentSummary = undefined
    host.remove()
  }

  return { show, clear }
}
