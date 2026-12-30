import Fold from '../../components/Fold'
import { fmtDate, fmtNum } from '../../lib/format'
import type { MedicineContent } from '../../lib/content-types'
import type { CSSProperties } from 'react'
import './Thirst.css'

export default function Thirst({ data }: { data: MedicineContent }) {
  const { thirst } = data

  // Сутки с 06:00 до 06:00 следующего дня: ночные приёмы после полуночи остаются в своём дне
  const START = 6 * 60
  const pos = (hhmm: string) => {
    const [h = 0, m = 0] = hhmm.split(':').map(Number)
    const min = (h * 60 + m - START + 1440) % 1440
    return (min / 1440) * 100
  }
  const ticks = [6, 12, 18, 0, 6].map((h, i) => ({
    label: `${String(h).padStart(2, '0')}`,
    left: i * 25
  }))
  const avg = thirst.days.length
    ? Math.round(
        thirst.days.reduce((s, d) => s + d.total, 0) / thirst.days.length
      )
    : 0
  return (
    <div className='widget-thirst widget-scope'>
      <Fold
        id='med.thirst'
        anchor='med-thirst'
        title='Жажда'
        summary={
          thirst.days.length
            ? `~${fmtNum(avg / 1000)} л в сутки${thirst.days.some((day) => day.night > 0) ? ', пьёт и ночью' : ''}`
            : undefined
        }
        color='teal'
      >
        <p className='text'>{thirst.summary}</p>

        <div className='days'>
          <div className='axis' aria-hidden='true'>
            {ticks.map((t) => (
              <span
                key={t.left}
                style={{ left: `${t.left}%` } as CSSProperties}
              >
                {t.label}
              </span>
            ))}
          </div>
          {[...thirst.days].reverse().map((d) => (
            <div key={d.date} className='day'>
              <span className='d-date'>{fmtDate(d.date)}</span>
              <span className='strip'>
                <span
                  className='night'
                  style={
                    { left: `${pos('00:00')}%`, right: '0' } as CSSProperties
                  }
                ></span>
                {d.entries.map(([t, ml], index) => (
                  <span
                    key={index}
                    className='sip'
                    style={
                      {
                        left: `${pos(t)}%`,
                        '--s': `${Math.sqrt(ml / 400)}`
                      } as CSSProperties
                    }
                    title={`${t} — ${ml} мл`}
                  ></span>
                ))}
              </span>
              <span className='d-total'>
                {fmtNum(d.total / 1000)} л
                <span className='d-night'>ночью {d.night} мл</span>
              </span>
            </div>
          ))}
        </div>
        <p className='footnote'>
          Дневник питья. Точка — один приём, размер — объём; тёмная зона — ночь.
        </p>
      </Fold>
    </div>
  )
}
