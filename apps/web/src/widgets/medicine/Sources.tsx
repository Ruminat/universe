import Fold from '../../components/Fold'
import { fmtDate } from '../../lib/format'
import type { MedicineContent } from '../../lib/content-types'
import './Sources.css'

export default function Sources({ data }: { data: MedicineContent }) {
  const total = data.files.reduce((n, f) => n + f.items.length, 0)
  const recentDocuments = [...data.newDriveDocuments].sort((a, b) => {
    const dateOf = (item: (typeof data.newDriveDocuments)[number]) =>
      'date' in item ? item.date : ''
    return dateOf(b).localeCompare(dateOf(a))
  })
  return (
    <div className='widget-sources widget-scope'>
      <Fold
        id='med.files'
        anchor='med-files'
        title='Исходные документы'
        summary={`${data.newDriveDocuments.length} PDF на Google Drive · архив`}
        color='plain'
      >
        <p className='meta'>
          Оригиналы доступны на Google Drive. Краткие сведения об обследованиях
          — в истории выше.
        </p>
        <ul className='recent-documents'>
          {recentDocuments.map((doc) => (
            <li key={doc.url}>
              <span className='doc-date'>
                {'date' in doc && doc.date ? fmtDate(doc.date) : 'Без даты'}
              </span>
              <a href={doc.url} target='_blank' rel='noopener noreferrer'>
                {doc.name}
              </a>
            </li>
          ))}
        </ul>
        <h3 className='archive-title'>Архивные записи</h3>
        <p className='meta'>
          Список из прежней папки medicine на Яндекс Диске. Не все файлы имеют
          прямые ссылки.
        </p>
        <div className='sections'>
          {data.files.map((f) => (
            <Fold
              key={f.id}
              id={`med.files.${f.id}`}
              title={f.folder}
              count={f.items.length}
              level={2}
              color='plain'
            >
              <ul className='list'>
                {f.items.map((it) => (
                  <li key={it}>{it}</li>
                ))}
              </ul>
            </Fold>
          ))}
        </div>
        <p className='footnote'>Всего {total} позиций</p>
      </Fold>
    </div>
  )
}
