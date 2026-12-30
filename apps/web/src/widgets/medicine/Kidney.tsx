import { Fragment } from 'react'
import Fold from '../../components/Fold'
import { fmtDate } from '../../lib/format'
import type { MedicineContent } from '../../lib/content-types'
import './Kidney.css'

export default function Kidney({ data }: { data: MedicineContent }) {
  const { studies, consults, other } = data.kidney

  // График: размер образования почки и аденомы надпочечника по датам
  const W = 640
  const H = 200
  const pad = { l: 34, r: 16, t: 26, b: 28 }
  const studyDates = studies.map(({ date }) => Date.parse(date))
  const first = Math.min(...studyDates)
  const lastDate = Math.max(...studyDates)
  const day = 86_400_000
  const margin = Math.max(25 * day, (lastDate - first) / 10)
  const t0 = first - margin
  const t1 = lastDate + margin
  const maxMm = Math.max(
    30,
    10 *
      Math.ceil(
        Math.max(
          0,
          ...studies.map(({ size, adrenal }) => Math.max(size ?? 0, adrenal))
        ) / 10
      )
  )
  const x = (iso: string) =>
    pad.l + ((Date.parse(iso) - t0) / (t1 - t0)) * (W - pad.l - pad.r)
  const y = (mm: number) => H - pad.b - (mm / maxMm) * (H - pad.t - pad.b)

  const kidneyPts = studies.filter((s) => s.size !== null)
  const adrenalPts = studies
  const line = (pts: { x: number; y: number }[]) =>
    pts
      .map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(' ')

  const bosniakTone = (b: string) =>
    b.startsWith('4')
      ? 'red'
      : b === 'III' || b.startsWith('3')
        ? 'orange'
        : b === 'IIF'
          ? 'yellow'
          : 'muted'

  const months = Math.max(1, Math.round((t1 - t0) / (31 * day) / 4))
  const ticks = studies.length
    ? Array.from({ length: 4 }, (_, i) => {
        const date = new Date(t0)
        return new Date(
          Date.UTC(
            date.getUTCFullYear(),
            date.getUTCMonth() + 1 + i * months,
            1
          )
        )
          .toISOString()
          .slice(0, 10)
      }).filter((date) => Date.parse(date) <= t1)
    : []
  const tickFormat = new Intl.DateTimeFormat('ru-RU', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC'
  })
  const tickLabel = (iso: string) =>
    tickFormat
      .format(Date.parse(iso))
      .replace(/\.? г\.$/, '')
      .replace('.', '')

  const last = studies.at(-1)
  const classes = Array.from(
    new Set(kidneyPts.map(({ bosniak }) => bosniak).filter(Boolean))
  )
  const summary = last
    ? [
        classes.length ? `Bosniak ${classes.join(' → ')}` : '',
        `${fmtDate(last.date)}${last.size === null ? ': не описано' : ''}`
      ]
        .filter(Boolean)
        .join(', ')
    : 'Исследований пока нет'
  return (
    <div className='widget-kidney widget-scope'>
      <Fold
        id='med.kidney'
        anchor='med-kidney'
        title='Почка и надпочечник'
        summary={summary}
        color='orange'
      >
        <figure className='chart'>
          <div className='chart-scroll'>
            <svg viewBox={`0 0 ${W} ${H}`}>
              <title>Размеры образований по датам</title>
              {Array.from({ length: maxMm / 10 + 1 }, (_, i) => i * 10).map(
                (mm) => (
                  <Fragment key={mm}>
                    <line
                      x1={pad.l}
                      x2={W - pad.r}
                      y1={y(mm)}
                      y2={y(mm)}
                      className='grid'
                    />
                    <text
                      x={pad.l - 6}
                      y={y(mm) + 3}
                      textAnchor='end'
                      className='axis'
                    >
                      {mm}
                    </text>
                  </Fragment>
                )
              )}
              {ticks.map((t) => (
                <text
                  key={t}
                  x={x(t)}
                  y={H - 8}
                  textAnchor='middle'
                  className='axis'
                >
                  {tickLabel(t)}
                </text>
              ))}
              <text
                x={pad.l - 6}
                y={pad.t - 12}
                textAnchor='end'
                className='axis'
              >
                мм
              </text>

              <path
                d={line(
                  adrenalPts.map((s) => ({ x: x(s.date), y: y(s.adrenal) }))
                )}
                className='ln ln-adrenal'
              />
              {adrenalPts.map((s) => (
                <circle
                  key={`${s.date}:${s.kind}`}
                  cx={x(s.date)}
                  cy={y(s.adrenal)}
                  r='4'
                  className='pt pt-adrenal'
                  tabIndex={0}
                >
                  <title>{`${fmtDate(s.date)} · надпочечник ${s.adrenalDims}`}</title>
                </circle>
              ))}

              <path
                d={line(
                  kidneyPts.map((s) => ({ x: x(s.date), y: y(s.size!) }))
                )}
                className='ln ln-kidney'
              />
              {kidneyPts.map((s) => (
                <g key={`${s.date}:${s.kind}`} className='kp' tabIndex={0}>
                  <circle
                    cx={x(s.date)}
                    cy={y(s.size!)}
                    r='5'
                    className={`pt tone-${bosniakTone(s.bosniak)}`}
                  />
                  <text
                    x={x(s.date)}
                    y={y(s.size!) + 22}
                    textAnchor='middle'
                    className={`bos tone-${bosniakTone(s.bosniak)}`}
                  >
                    {s.bosniak}
                  </text>
                  <title>{`${fmtDate(s.date)} · ${s.kind}, ${s.place} · ${s.dims}, Bosniak ${s.bosniak}`}</title>
                </g>
              ))}
              {studies
                .filter((s) => s.size === null)
                .map((s) => (
                  <g key={`${s.date}:${s.kind}`} tabIndex={0}>
                    <circle
                      cx={x(s.date)}
                      cy={y(15)}
                      r='5'
                      className='pt pt-missing'
                    />
                    <text
                      x={x(s.date)}
                      y={y(15) + 22}
                      textAnchor='middle'
                      className='bos tone-muted'
                    >
                      ?
                    </text>
                    <title>{`${fmtDate(s.date)} · ${s.kind}, ${s.place} · образование почки не описано`}</title>
                  </g>
                ))}
            </svg>
          </div>
          <figcaption className='legend'>
            <span>
              <i className='sw sw-kidney'></i>образование почки, подпись — класс
              Bosniak
            </span>
            <span>
              <i className='sw sw-adrenal'></i>образование надпочечника
            </span>
            <span>
              <i className='sw sw-missing'></i>не описано
            </span>
          </figcaption>
        </figure>

        <table className='studies' aria-label='Исследования'>
          <tbody>
            {[...studies].reverse().map((s) => (
              <tr key={`${s.date}:${s.kind}`} className='study'>
                <td className='s-date'>{fmtDate(s.date)}</td>
                <td className='s-what'>
                  <span className='s-kind'>{s.kind}</span>
                  <span className='s-place'>{s.place}</span>
                </td>
                <td className='s-size'>{s.dims}</td>
                <td>
                  <span className='tag' data-tone={bosniakTone(s.bosniak)}>
                    {s.bosniak === '—' ? '—' : `Bosniak ${s.bosniak}`}
                  </span>
                </td>
                <td className='s-note'>{s.note}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className='sections'>
          {[...consults].reverse().map((c) => (
            <Fold
              key={c.id}
              id={`med.kidney.consult.${c.id}`}
              title={`${fmtDate(c.date)} · ${c.who}`}
              summary={c.place}
              level={2}
              color='orange'
            >
              <p className='dx'>{c.diagnosis}</p>
              <ul className='plan'>
                {c.plan.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </Fold>
          ))}

          <Fold
            id='med.kidney.bosniak'
            title='Что значит Bosniak'
            summary='Справка, не из документов'
            level={2}
            color='blue'
          >
            <dl className='bosniak'>
              <div>
                <dt>
                  <span className='tag' data-tone='muted'>
                    I–II
                  </span>
                </dt>
                <dd>Простые кисты, доброкачественные</dd>
              </div>
              <div>
                <dt>
                  <span className='tag' data-tone='yellow'>
                    IIF
                  </span>
                </dt>
                <dd>Скорее доброкачественная, наблюдают в динамике</dd>
              </div>
              <div>
                <dt>
                  <span className='tag' data-tone='orange'>
                    III
                  </span>
                </dt>
                <dd>
                  Неопределённая: примерно половина злокачественные, обычно
                  обсуждают операцию
                </dd>
              </div>
              <div>
                <dt>
                  <span className='tag' data-tone='red'>
                    IV
                  </span>
                </dt>
                <dd>
                  Высокая вероятность злокачественности, обычно рекомендуют
                  операцию
                </dd>
              </div>
            </dl>
          </Fold>

          <Fold
            id='med.kidney.other'
            title='Попутные находки'
            count={other.length}
            level={2}
            color='blue'
          >
            <ul className='plan'>
              {other.map((o) => (
                <li key={o}>{o}</li>
              ))}
            </ul>
          </Fold>
        </div>
      </Fold>
    </div>
  )
}
