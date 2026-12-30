import { fmtPartialDate } from '../../lib/format'
import Fold from '../../components/Fold'
import type { MedicineContent } from '../../lib/content-types'
import './Teeth.css'

export default function Teeth({ data }: { data: MedicineContent }) {
  return (
    <div className='widget-teeth widget-scope'>
      <Fold
        id='med.teeth'
        anchor='med-teeth'
        title='Зубы'
        summary={`${data.teeth.length} КТ, описаний нет`}
        color='green'
      >
        <ul className='list'>
          {[...data.teeth]
            .sort((a, b) => b.date.localeCompare(a.date))
            .map((t) => (
              <li key={`${t.date}:${t.what}`}>
                <span className='t-date'>{fmtPartialDate(t.date)}</span>
                <span>{t.what}</span>
                <span className='t-how'>{t.how}</span>
              </li>
            ))}
        </ul>
        <p className='footnote'>
          В папке только сами снимки и программы для просмотра под Windows.
          Заключения стоматолога нет — стоит попросить у клиники.
        </p>
      </Fold>
    </div>
  )
}
