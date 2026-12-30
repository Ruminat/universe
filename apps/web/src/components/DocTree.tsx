import type { DocNode, DocFile, Kind } from '../lib/document-tree'
import { fmtPartialDate } from '../lib/format'
import { safeMarkdownHref } from './SafeMarkdownLink'
import './DocTree.css'

const icons: Record<Kind | 'folder' | 'series', string> = {
  pdf: 'M4 1.5h5.5L13 5v9.5H4zM9.5 1.5V5H13M6 9h5m-5 2.5h3.5',
  doc: 'M4 1.5h5.5L13 5v9.5H4zM9.5 1.5V5H13M6 8h5m-5 2h5m-5 2h3',
  file: 'M4 1.5h5.5L13 5v9.5H4zM9.5 1.5V5H13',
  image:
    'M2 3h12v10H2zM2.5 12l3.5-3.5 2.5 2.5 2-2 3 3M5.5 5.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  sheet: 'M2.5 2.5h11v11h-11zM2.5 6.5h11m-11 3.5h11M6.5 6.5v7',
  archive: 'M2.5 2.5h11v11h-11zM8 2.5v2m0 1v1m0 1v1M7 9h2v2.5H7z',
  xml: 'M5.5 4.5L2 8l3.5 3.5m5-7L14 8l-3.5 3.5M9 3l-2 10',
  cad: 'M2.5 13.5V2.5l11 11zM5 11V8l3 3z',
  folder:
    'M1.5 4a1 1 0 0 1 1-1h3.6l1.4 1.5h6a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z',
  series: 'M5 1.5h6.5V12M3 3.5h6.5v11H3z'
}

const fileKinds: Record<Kind, string> = {
  pdf: 'PDF',
  doc: 'Текст',
  image: 'Изображение',
  sheet: 'Таблица',
  archive: 'Архив',
  xml: 'XML',
  cad: 'Чертёж',
  file: 'Файл'
}

export function documentYears(from?: string, to?: string) {
  if (!from || !to) return undefined
  const first = from.slice(0, 4)
  const last = to.slice(0, 4)
  return first === last ? first : `${first}–${last}`
}

function fileTooltip(file: DocFile, hasLink: boolean) {
  const size =
    file.size >= 1_000_000
      ? `${(file.size / 1_000_000).toFixed(1).replace('.', ',')} МБ`
      : `${Math.max(1, Math.round(file.size / 1000))} КБ`

  return [
    `${file.name} · ${size}`,
    `docs/${file.path}`,
    file.src !== file.path ? `На Яндекс Диске: docs/${file.src}` : '',
    hasLink ? '' : 'Ссылки пока нет',
    file.same.length
      ? `Тот же файл: ${file.same.map((path) => `docs/${path}`).join(', ')}`
      : ''
  ]
    .filter(Boolean)
    .join('\n')
}

function TreeIcon({ kind }: { kind: keyof typeof icons }) {
  return (
    <svg
      className={`doc-icon k-${kind}`}
      viewBox='0 0 16 16'
      aria-hidden='true'
    >
      <path d={icons[kind]} />
    </svg>
  )
}

function SignatureIcon({ label }: { label?: string }) {
  return (
    <svg
      viewBox='0 0 16 16'
      aria-hidden={label ? undefined : true}
      aria-label={label}
    >
      <circle cx='8' cy='6.5' r='4' />
      <path d='M5.8 9.8L5 14.5l3-1.5 3 1.5-.8-4.7' />
    </svg>
  )
}

function FileRow({ file }: { file: DocFile }) {
  const url = safeMarkdownHref(file.url)
  const date = file.date ? fmtPartialDate(file.date) : undefined
  const query = [file.title, file.gist, file.path, file.date, date]
    .join(' ')
    .toLowerCase()

  return (
    <li
      className='doc-row doc-file'
      data-doc=''
      data-q={query}
      title={fileTooltip(file, Boolean(url))}
    >
      <TreeIcon kind={file.kind} />
      <div className='doc-description'>
        {url ? (
          <a
            className='doc-title'
            href={url}
            target='_blank'
            rel='noopener noreferrer'
          >
            {file.title}
          </a>
        ) : (
          <span className='doc-title'>{file.title}</span>
        )}
        {file.gist && <div className='footnote doc-gist'>{file.gist}</div>}
        <div className='meta doc-meta'>
          <span>{fileKinds[file.kind]}</span>
          {!url && <span>Нет ссылки</span>}
          {file.sigs.map((signature) => {
            const href = safeMarkdownHref(signature.url)
            return href ? (
              <a
                key={signature.src}
                className='doc-signature'
                href={href}
                target='_blank'
                rel='noopener noreferrer'
                aria-label='Электронная подпись'
              >
                <SignatureIcon />
              </a>
            ) : (
              <span key={signature.src} className='doc-signature'>
                <SignatureIcon label='Есть электронная подпись' />
              </span>
            )
          })}
          {file.same.length > 0 && (
            <span aria-label='Есть копия в другой папке'>
              ×{file.same.length + 1}
            </span>
          )}
          {date && <time dateTime={file.date}>{date}</time>}
        </div>
      </div>
    </li>
  )
}

export default function DocTree({ nodes }: { nodes: DocNode[] }) {
  return (
    <ul className='widget-doc-tree'>
      {nodes.map((node) =>
        node.type === 'file' ? (
          <FileRow key={node.src} file={node} />
        ) : (
          <li key={node.key} data-grp=''>
            <details>
              <summary className='doc-row doc-group'>
                <TreeIcon kind={node.type} />
                <span className='doc-description'>
                  <span className='doc-title'>{node.name}</span>
                  <span className='meta doc-meta'>
                    <span>{node.type === 'folder' ? 'Папка' : 'Серия'}</span>
                    <span>{node.count}</span>
                    {documentYears(node.from, node.to) && (
                      <span>{documentYears(node.from, node.to)}</span>
                    )}
                  </span>
                </span>
                <svg
                  className='doc-chevron'
                  viewBox='0 0 16 16'
                  aria-hidden='true'
                >
                  <path d='m6 4 4 4-4 4' />
                </svg>
              </summary>
              <DocTree nodes={node.children} />
            </details>
          </li>
        )
      )}
    </ul>
  )
}
