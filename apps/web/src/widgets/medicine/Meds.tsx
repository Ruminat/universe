import Fold from '../../components/Fold'
import { fmtDate } from '../../lib/format'
import type { MedicineContent } from '../../lib/content-types'
import './Meds.css'

export default function Meds({ data }: { data: MedicineContent }) {
  const { meds, recentCare } = data
  return (
    <div className='widget-meds widget-scope'>
      <Fold
        id='med.meds'
        anchor='med-meds'
        title='Назначения и образ жизни'
        summary={`Последний приём ${fmtDate(recentCare.date)}`}
        color='plain'
      >
        <div className='recent-care'>
          <p className='meta'>
            {fmtDate(recentCare.date)} · {recentCare.doctor}
          </p>
          <p>
            <strong>Новое назначение:</strong> {recentCare.prescription}
          </p>
          <ul className='list'>
            {recentCare.followup.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        <p className='meta'>
          Прежние рекомендации · {fmtDate(meds.date)} · {meds.doctor}
        </p>
        <ul className='meds'>
          {meds.items.map((m) => (
            <li key={m.name} data-ongoing={String(m.ongoing)}>
              <span className='m-name'>{m.name}</span>
              <span className='m-dose'>{m.dose}</span>
              <span className='m-dur'>
                {m.ongoing ? 'постоянно' : 'курс'} · {m.duration}
              </span>
            </li>
          ))}
        </ul>

        <div className='sections'>
          <Fold
            id='med.meds.risks'
            title='Факторы риска'
            count={meds.risks.length}
            level={2}
            color='orange'
          >
            <ul className='list'>
              {meds.risks.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </Fold>
          <Fold
            id='med.meds.lifestyle'
            title='Рекомендации'
            summary='Питание, вода, движение'
            level={2}
            color='green'
          >
            <ul className='list'>
              {meds.lifestyle.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </Fold>
        </div>
      </Fold>
    </div>
  )
}
