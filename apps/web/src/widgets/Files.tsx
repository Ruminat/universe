import Fold from '../components/Fold'
import { useEffect, useRef } from 'react'
import DocTree, { documentYears } from '../components/DocTree'
import { documentTree, type DocumentContent } from '../lib/document-tree'
import { getFoldState } from '../lib/fold-state'
import {
  documentFolderAppearance,
  documentIcons,
  documentsAppearance
} from './document-appearance'
import './Files.css'

export default function Files({
  documents,
  id = 'files',
  title = 'Документы'
}: {
  documents: DocumentContent[]
  id?: string
  title?: string
}) {
  const { tops, total, linked } = documentTree(documents)
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!container.current) return undefined
    return setupDocuments(container.current)
  }, [documents])

  return (
    <div className='widget-files widget-scope' ref={container}>
      <Fold
        id={id}
        legacyId={id === 'files' ? undefined : 'files'}
        title={title}
        count={total}
        {...documentsAppearance}
      >
        <div className='document-tools'>
          <div className='document-search'>
            <svg viewBox='0 0 256 256' aria-hidden='true'>
              <path d={documentIcons.search} fill='currentColor' />
            </svg>
            <input
              type='search'
              className='input'
              placeholder='Название, описание или дата…'
              aria-label='Поиск документов'
              data-docs-search=''
            />
          </div>
          <output className='meta' data-docs-found='' />
        </div>

        <div className='document-folders' data-docs=''>
          {tops.map((t) => (
            <div key={t.key} data-docs-top=''>
              <Fold
                id={`${id === 'files' ? 'files' : id}.${t.name}`}
                legacyId={id === 'files' ? undefined : `files.${t.name}`}
                title={t.name}
                count={t.count}
                date={documentYears(t.from, t.to) ?? ''}
                level={2}
                {...documentFolderAppearance(t.name)}
              >
                <DocTree nodes={t.children} />
              </Fold>
            </div>
          ))}
        </div>

        {linked < total && (
          <p className='footnote'>
            Ссылки на Google Drive доступны для {linked} из {total}.
          </p>
        )}
      </Fold>
    </div>
  )
}

function setupDocuments(container: HTMLElement) {
  const root = container.querySelector<HTMLElement>('[data-docs]')
  const search = container.querySelector<HTMLInputElement>('[data-docs-search]')
  const found = container.querySelector<HTMLElement>('[data-docs-found]')

  if (!root || !search || !found) return undefined

  const controller = new AbortController()
  const { signal } = controller
  const tops = Array.from(root.querySelectorAll<HTMLElement>('[data-docs-top]'))
  const details = Array.from(
    root.querySelectorAll<HTMLDetailsElement>('details')
  )
  // Что было раскрыто до поиска — вернём, когда поиск очистят
  let saved: { folds: string[]; details: boolean[] } | null = null

  const foldOf = (top: HTMLElement) =>
    top.querySelector<HTMLElement>('[data-fold]')!
  const setFold = (el: HTMLElement, open: string) => {
    el.dataset.open = open
    el.querySelector(':scope > .fold-head')?.setAttribute('aria-expanded', open)
  }

  // После поиска раскладка — из общего состояния (его кэш в localStorage, см. Base.astro):
  // во время поиска блок могли свернуть руками или с другого устройства
  const latest = (id: string) => getFoldState()[id]?.toString()

  const applyFilter = () => {
    const q = search.value.trim().toLowerCase()
    if (q && !saved)
      saved = {
        folds: tops.map((t) => foldOf(t).dataset.open!),
        details: details.map((d) => d.open)
      }

    let n = 0
    root.querySelectorAll<HTMLElement>('[data-doc]').forEach((li) => {
      const ok = !q || li.dataset.q!.includes(q)
      li.hidden = !ok
      if (ok) n++
    })
    // Группы: прячем пустые, раскрываем те, где есть найденное (снизу вверх)
    ;[...root.querySelectorAll<HTMLElement>('[data-grp]')]
      .reverse()
      .forEach((g) => {
        const hit = !!g.querySelector('[data-doc]:not([hidden])')
        g.hidden = !!q && !hit
        if (q) g.querySelector('details')!.open = hit
      })
    tops.forEach((t, i) => {
      const hit = !!t.querySelector('[data-doc]:not([hidden])')
      t.hidden = !!q && !hit
      if (q) setFold(foldOf(t), String(hit))
      else if (saved)
        setFold(
          foldOf(t),
          latest(foldOf(t).dataset.fold!) ??
            saved.folds[i] ??
            foldOf(t).dataset.open ??
            'false'
        )
    })
    if (!q && saved) {
      details.forEach((d, i) => (d.open = saved!.details[i] ?? d.open))
      saved = null
    }

    // Пока идёт поиск, синхронизация не сворачивает найденное обратно (см. apply в Base.astro)
    root.toggleAttribute('data-fold-hold', !!q)
    found.textContent = q ? (n ? `Найдено: ${n}` : 'Ничего не найдено') : ''
  }

  search.addEventListener('input', applyFilter, { signal })

  // Поиск по сайту ведёт к документу, скрытому здешним фильтром: очищаем фильтр
  root.addEventListener(
    'search:reveal',
    (e) => {
      if (!(e.target as HTMLElement).closest('[hidden]')) return
      search.value = ''
      applyFilter()
    },
    { signal }
  )

  if (search.value.trim()) applyFilter()

  return () => {
    controller.abort()
    root.removeAttribute('data-fold-hold')
    root
      .querySelectorAll<HTMLElement>('[data-doc], [data-grp], [data-docs-top]')
      .forEach((el) => {
        el.hidden = false
      })
  }
}
