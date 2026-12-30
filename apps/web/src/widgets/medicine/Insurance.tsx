import Fold from '../../components/Fold'
import { fmtDate } from '../../lib/format'
import type { MedicineContent } from '../../lib/content-types'
import './Insurance.css'

export default function Insurance({ data }: { data: MedicineContent }) {
  const { current, previous } = data.insurance
  const tel = (s: string) => `tel:${s.replace(/[^\d+]/g, '')}`
  return (
    <div className='widget-insurance widget-scope'>
      <Fold
        id='med.insurance'
        anchor='med-insurance'
        title='Страховка'
        summary={`ДМС ${current.company} до ${fmtDate(current.to)}`}
        color='plain'
      >
        <div className='policy'>
          <div className='p-main'>
            <span className='p-company'>ДМС {current.company}</span>
            <span className='p-period'>
              {fmtDate(current.from)} — {fmtDate(current.to)} · {current.city} ·
              через {current.via}
            </span>
          </div>
          <span className='tag' data-countdown={current.to}></span>
        </div>

        <ul className='phones'>
          {current.phones.map((p) => (
            <li key={p.label}>
              <span className='ph-label'>{p.label}</span>{' '}
              <a href={tel(p.value)} className='ph'>
                {p.value}
              </a>
            </li>
          ))}
        </ul>

        <ul className='covers'>
          {current.covers.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>

        <p className='accident'>{current.accident}</p>
        <p className='footnote'>{previous}</p>
      </Fold>
    </div>
  )
}
