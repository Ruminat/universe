import { Fragment } from 'react'
import Fold from '../components/Fold'
import { fmtDate } from '../lib/format'
import type { PoliticsContent } from '../lib/content-types'
import './Politics.css'

export default function Politics({ data }: { data: PoliticsContent }) {
  // Компас: x — экономика (−10 левые … +10 правые),
  // y — власть (−10 свобода внизу … +10 авторитаризм вверху).
  const S = 160
  const H = S / 2
  const compass = data.compass
  const px = H + ((compass?.economic ?? 0) / 10) * H
  const py = H - ((compass?.social ?? 0) / 10) * H
  const signed = (n: number) =>
    n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0'
  return (
    <div className='widget-politics widget-scope'>
      <Fold
        id='politics'
        title='Политические взгляды'
        summary={data.summary ?? ''}
        color='teal'
        open
      >
        {(compass || data.label || data.principle) && (
          <div className='profile'>
            {compass && (
              <svg className='compass' viewBox={`-14 -14 ${S + 28} ${S + 28}`}>
                <title>{`Политический компас: экономика ${signed(compass.economic)}, власть ${signed(compass.social)}`}</title>
                <rect
                  x='0'
                  y='0'
                  width={H}
                  height={H}
                  fill='var(--tok-orange)'
                  opacity='0.1'
                />
                <rect
                  x={H}
                  y='0'
                  width={H}
                  height={H}
                  fill='var(--tok-blue)'
                  opacity='0.1'
                />
                <rect
                  x='0'
                  y={H}
                  width={H}
                  height={H}
                  fill='var(--tok-green)'
                  opacity='0.14'
                />
                <rect
                  x={H}
                  y={H}
                  width={H}
                  height={H}
                  fill='var(--tok-purple)'
                  opacity='0.12'
                />
                {[1, 2, 3].map((i) => (
                  <Fragment key={i}>
                    <line
                      x1={(S / 4) * i}
                      y1='0'
                      x2={(S / 4) * i}
                      y2={S}
                      className='grid'
                    />
                    <line
                      x1='0'
                      y1={(S / 4) * i}
                      x2={S}
                      y2={(S / 4) * i}
                      className='grid'
                    />
                  </Fragment>
                ))}
                <rect x='0' y='0' width={S} height={S} className='frame' />
                <line x1={H} y1='0' x2={H} y2={S} className='axis' />
                <line x1='0' y1={H} x2={S} y2={H} className='axis' />
                <text x={H} y='-4' textAnchor='middle' className='lbl'>
                  власть
                </text>
                <text x={H} y={S + 11} textAnchor='middle' className='lbl'>
                  свобода
                </text>
                <text x='-4' y={H + 3} textAnchor='end' className='lbl'>
                  Л
                </text>
                <text x={S + 4} y={H + 3} className='lbl'>
                  П
                </text>
                <circle cx={px} cy={py} r='9' className='halo' />
                <circle cx={px} cy={py} r='4' className='dot' />
              </svg>
            )}

            <div className='profile-text'>
              {data.label && <p className='label'>{data.label}</p>}
              {data.principle && <p className='principle'>{data.principle}</p>}
              {compass && (
                <dl className='coords'>
                  <div>
                    <dt>экономика</dt>
                    <dd>{signed(compass.economic)}</dd>
                  </div>
                  <div>
                    <dt>власть</dt>
                    <dd>{signed(compass.social)}</dd>
                  </div>
                </dl>
              )}
            </div>
          </div>
        )}

        <div className='sections'>
          {data.sections.map((s) => (
            <Fold
              key={s.id}
              id={`politics.${s.id}`}
              title={s.title}
              summary={s.summary}
              level={2}
              color={s.color}
            >
              <dl className='items'>
                {s.items.map((i) => (
                  <div key={i.topic} className='item'>
                    <dt>{i.topic}</dt>
                    <dd>{i.position}</dd>
                  </div>
                ))}
              </dl>
            </Fold>
          ))}
        </div>

        {data.updated && (
          <p className='footnote'>Обновлено {fmtDate(data.updated)}</p>
        )}
      </Fold>
    </div>
  )
}
