import Fold from '../../components/Fold'
import { fmtDate } from '../../lib/format'
import type { MedicineContent } from '../../lib/content-types'
import './Gi.css'

export default function Gi({ data }: { data: MedicineContent }) {
  const { gi } = data
  const badCount = gi.stool.filter((s) => s.bad).length
  return (
    <div className='widget-gi widget-scope'>
      <Fold
        id='med.gi'
        anchor='med-gi'
        title='ЖКТ'
        summary={gi.diagnoses.map(({ text }) => text).join(', ')}
        color='yellow'
      >
        <ul className='dx'>
          {gi.diagnoses.map((d) => (
            <li key={d.text}>
              {d.code ? (
                <span className='code'>{d.code}</span>
              ) : (
                <span className='code code-none'>—</span>
              )}
              <span>{d.text}</span>
            </li>
          ))}
        </ul>
        <p className='complaints'>{gi.complaints}</p>

        <Fold
          id='med.gi.stool'
          title={`Копрограмма: ${gi.stoolDates.map((date) => date.slice(0, 4)).join(' и ')}`}
          summary={`хуже стало: ${badCount}`}
          level={2}
          color='yellow'
        >
          <table className='cmp'>
            <tbody>
              <tr className='cmp-row cmp-head'>
                <th aria-label='Показатель' />
                <th>{fmtDate(gi.stoolDates[0] ?? '')}</th>
                <th>{fmtDate(gi.stoolDates[1] ?? '')}</th>
              </tr>
              {gi.stool.map((s) => (
                <tr
                  key={s.name}
                  className='cmp-row'

                  data-bad={String(s.bad)}
                >
                  <td>{s.name}</td>
                  <td className='cmp-val'>{s.a}</td>
                  <td className='cmp-val cmp-new'>{s.b}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Fold>

        <p className='diet'>{gi.diet}</p>
      </Fold>
    </div>
  )
}
