import Fold from '../../components/Fold'
import { fmtDate, fmtNum } from '../../lib/format'
import type { MedicineContent } from '../../lib/content-types'
import type { CSSProperties } from 'react'
import './Labs.css'

export default function Labs({ data }: { data: MedicineContent }) {
  type Ref = { lo?: number | undefined; hi?: number | undefined }
  type Raw = number | { v: number; lo?: number; hi?: number }

  const dates = data.labDates

  // Значение вне нормы? Для значения можно указать свой референс (у разных лабораторий он разный)
  function evaluate(raw: Raw, row: Ref) {
    const v = typeof raw === 'number' ? raw : raw.v
    const ref =
      typeof raw === 'number'
        ? row
        : { lo: raw.lo ?? row.lo, hi: raw.hi ?? row.hi }
    const state =
      ref.lo !== undefined && v < ref.lo
        ? 'low'
        : ref.hi !== undefined && v > ref.hi
          ? 'high'
          : 'ok'
    return { v, ref, state }
  }

  function refText(r: Ref) {
    if (r.lo !== undefined && r.hi !== undefined)
      return r.lo === 0
        ? `< ${fmtNum(r.hi)}`
        : `${fmtNum(r.lo)}–${fmtNum(r.hi)}`
    if (r.hi !== undefined) return `< ${fmtNum(r.hi)}`
    if (r.lo !== undefined) return `> ${fmtNum(r.lo)}`
    return 'не указан'
  }

  // Положение значения на шкале: зелёная зона — норма, по бокам запас
  function scale(v: number, r: Ref) {
    let min: number
    let max: number
    if (r.lo !== undefined && r.hi !== undefined) {
      const span = r.hi - r.lo
      min = r.lo === 0 ? 0 : r.lo - span * 0.4
      max = r.hi + span * 0.4
    } else if (r.hi !== undefined) {
      min = 0
      max = r.hi * 1.6
    } else {
      min = 0
      max = r.lo! * 2
    }
    const pos = (n: number) =>
      Math.min(100, Math.max(0, ((n - min) / (max - min)) * 100))
    return { marker: pos(v), from: pos(r.lo ?? min), to: pos(r.hi ?? max) }
  }

  const rows = data.labs.map((l) => {
    const row: Ref = {
      lo: 'lo' in l ? l.lo : undefined,
      hi: 'hi' in l ? l.hi : undefined
    }
    const cells = dates.map((d) => {
      const raw = (l.values as Record<string, Raw>)[d.key]
      return raw === undefined ? null : evaluate(raw, row)
    })
    const filled = cells.filter((c) => c !== null)
    const latest = filled[filled.length - 1] ?? null
    const prev = filled.length > 1 ? filled[filled.length - 2] : null
    const trend: 'up' | 'down' | 'same' | null =
      latest && prev
        ? latest.v > prev.v
          ? 'up'
          : latest.v < prev.v
            ? 'down'
            : 'same'
        : null
    const hasRange = row.lo !== undefined || row.hi !== undefined
    return {
      ...l,
      text: 'text' in l ? l.text : undefined,
      note: 'note' in l ? l.note : undefined,
      cells,
      latest,
      trend,
      ref: refText(row),
      bar: latest && hasRange ? scale(latest.v, latest.ref) : null,
      flagged: latest?.state !== undefined && latest.state !== 'ok'
    }
  })

  const flaggedCount = rows.filter((r) => r.flagged).length
  const categories = data.labCategories.map((c) => ({
    ...c,
    rows: rows.filter((r) => r.cat === c.id)
  }))
  // Тренд — другими стрелками, чем «выше/ниже нормы» (↑/↓ у значения)
  const arrow = { up: '↗', down: '↘', same: '→' } as const
  return (
    <div className='widget-labs widget-scope'>
      <Fold
        id='med.labs'
        anchor='med-labs'
        title='Анализы'
        summary={`${flaggedCount} вне нормы из ${rows.length}`}
        color='blue'
      >
        <div className='controls' data-labs-controls=''>
          <fieldset className='chips' aria-label='Какие показатели'>
            <button
              type='button'
              className='chip'
              data-flag='flagged'
              aria-pressed='true'
            >
              Вне нормы <span className='count'>{flaggedCount}</span>
            </button>
            <button
              type='button'
              className='chip'
              data-flag='all'
              aria-pressed='false'
            >
              Все <span className='count'>{rows.length}</span>
            </button>
          </fieldset>
          <fieldset className='chips' aria-label='Категории'>
            {categories.map((c) => (
              <button
                type='button'
                className='chip'
                key={c.id}
                data-cat={c.id}
                aria-pressed='false'
              >
                {c.title}
              </button>
            ))}
          </fieldset>
          <input
            className='search input'
            type='search'
            placeholder='Найти показатель'
            aria-label='Найти показатель'
            data-labs-search=''
          />
        </div>

        <div className='table' data-labs=''>
          <div className='thead' aria-hidden='true'>
            <span>Показатель</span>
            {dates.map((d) => (
              <span key={d.key} className='th-date' title={d.lab}>
                {d.label}
              </span>
            ))}
            <span>Норма и последнее значение</span>
          </div>

          {categories.map((c) => (
            <div key={c.id} className='group' data-group={c.id}>
              <div className='group-title'>{c.title}</div>
              {c.rows.map((r) => (
                <div
                  key={r.id}
                  className='row'
                  data-search-item=''
                  data-cat={r.cat}
                  data-flagged={String(r.flagged)}
                  data-name={r.name.toLowerCase()}
                >
                  <span className='name'>
                    {r.name}
                    {r.unit && <span className='unit'>{r.unit}</span>}
                    {r.note && <span className='note'>{r.note}</span>}
                  </span>
                  {r.text ? (
                    <span className='text-result'>{r.text}</span>
                  ) : (
                    dates.map((d, i) => {
                      const c = r.cells[i]
                      return (
                        <span
                          key={d.key}
                          className={`val v${i + 1}`}
                          data-state={c?.state ?? 'none'}
                          data-label={d.label}
                        >
                          {c ? fmtNum(c.v) : '—'}
                        </span>
                      )
                    })
                  )}
                  {!r.text && (
                    <span className='range'>
                      {r.bar ? (
                        <span className='bar' data-state={r.latest!.state}>
                          <span
                            className='bar-ok'
                            style={
                              {
                                left: `${r.bar.from}%`,
                                width: `${r.bar.to - r.bar.from}%`
                              } as CSSProperties
                            }
                          ></span>
                          <span
                            className='bar-mark'
                            style={
                              { left: `${r.bar.marker}%` } as CSSProperties
                            }
                          ></span>
                        </span>
                      ) : (
                        <span className='bar-none'></span>
                      )}
                      <span className='ref'>
                        {r.ref}
                        {r.trend && (
                          <span
                            className='trend'
                            data-trend={r.trend}
                            title='по сравнению с прошлым анализом'
                            aria-label={`по сравнению с прошлым анализом: ${{ up: 'вырос', down: 'снизился', same: 'не изменился' }[r.trend]}`}
                          >
                            {arrow[r.trend]}
                          </span>
                        )}
                      </span>
                    </span>
                  )}
                </div>
              ))}
            </div>
          ))}

          <p className='empty' data-labs-empty='' hidden>
            Ничего не нашлось
          </p>
        </div>

        <ul className='other'>
          {data.otherTests.map((t) => (
            <li key={`${t.date}:${t.name}`}>
              <span className='o-name'>{t.name}</span>{' '}
              <span className='o-date'>{fmtDate(t.date)}</span> — {t.result}
            </li>
          ))}
        </ul>

        <p className='footnote'>
          Шкала: зелёная полоса — норма, отметка — последнее значение. Норма —
          по последней лаборатории; если старая лаборатория давала другую,
          значение сравнивается с её нормой.
        </p>
      </Fold>
    </div>
  )
}

export function setupLabs(container: HTMLElement, signal?: AbortSignal) {
  const root = container.querySelector<HTMLElement>('[data-labs]')
  const controls = container.querySelector<HTMLElement>('[data-labs-controls]')
  if (root && controls) {
    const listenerOptions = signal ? { signal } : undefined
    const rows = Array.from(root.querySelectorAll<HTMLElement>('.row'))
    const groups = Array.from(root.querySelectorAll<HTMLElement>('.group'))
    const empty = root.querySelector<HTMLElement>('[data-labs-empty]')!
    const flagBtns = Array.from(
      controls.querySelectorAll<HTMLButtonElement>('[data-flag]')
    )
    const catBtns = Array.from(
      controls.querySelectorAll<HTMLButtonElement>('[data-cat]')
    )
    const search =
      controls.querySelector<HTMLInputElement>('[data-labs-search]')!

    let onlyFlagged = true
    const cats = new Set<string>()

    const render = () => {
      const q = search.value.trim().toLowerCase()
      controls.toggleAttribute(
        'data-transient-layout',
        !onlyFlagged || cats.size > 0 || !!q
      )
      let shown = 0
      for (const r of rows) {
        const ok =
          (!onlyFlagged || r.dataset.flagged === 'true') &&
          (cats.size === 0 || cats.has(r.dataset.cat!)) &&
          (!q || r.dataset.name!.includes(q))
        r.hidden = !ok
        if (ok) shown++
      }
      for (const g of groups) g.hidden = !g.querySelector('.row:not([hidden])')
      empty.hidden = shown > 0
    }

    for (const b of flagBtns) {
      b.addEventListener(
        'click',
        () => {
          onlyFlagged = b.dataset.flag === 'flagged'
          for (const x of flagBtns)
            x.setAttribute('aria-pressed', String(x === b))
          render()
        },
        listenerOptions
      )
    }

    for (const b of catBtns) {
      b.addEventListener(
        'click',
        () => {
          const id = b.dataset.cat!
          if (cats.has(id)) cats.delete(id)
          else cats.add(id)
          b.setAttribute('aria-pressed', String(cats.has(id)))
          render()
        },
        listenerOptions
      )
    }

    // Поиск ищет по всем показателям, а не только по тем, что вне нормы
    search.addEventListener(
      'input',
      () => {
        if (search.value.trim() && onlyFlagged)
          flagBtns.find((b) => b.dataset.flag === 'all')!.click()
        render()
      },
      listenerOptions
    )

    // Поиск по сайту ведёт к строке, скрытой фильтром: сбрасываем фильтры (src/lib/search.ts, reveal в Base.astro)
    root.addEventListener(
      'search:reveal',
      (e) => {
        if (!(e.target as HTMLElement).hidden) return
        search.value = ''
        cats.clear()
        for (const b of catBtns) b.setAttribute('aria-pressed', 'false')
        flagBtns.find((b) => b.dataset.flag === 'all')!.click()
      },
      listenerOptions
    )

    render()
  }
}
