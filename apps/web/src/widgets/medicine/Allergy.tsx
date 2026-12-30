import Fold from '../../components/Fold'
import { fmtDate, fmtNum } from '../../lib/format'
import type { MedicineContent } from '../../lib/content-types'
import type { CSSProperties } from 'react'
import './Allergy.css'

export default function Allergy({ data }: { data: MedicineContent }) {
  const { allergy } = data
  const max = Math.max(0.3, ...allergy.items.map((i) => i.value))
  const groups = [...new Set(allergy.items.map((i) => i.group))]

  // Классы ALEX, kUA/L
  const level = (v: number) =>
    v >= 15 ? 'very-high' : v >= 5 ? 'high' : v >= 1 ? 'mid' : 'low'
  const levelLabel = {
    'very-high': 'очень высокий',
    high: 'высокий',
    mid: 'средний',
    low: 'низкий'
  } as const
  return (
    <div className='widget-allergy widget-scope'>
      <Fold
        id='med.allergy'
        anchor='med-allergy'
        title='Аллергия'
        summary={Array.from(
          new Set(
            allergy.items
              .toSorted((a, b) => b.value - a.value)
              .map(({ name }) => name)
          )
        )
          .slice(0, 4)
          .join(', ')}
        color='purple'
      >
        <p className='meta'>
          {allergy.test}, {fmtDate(allergy.date)} · положительных{' '}
          {allergy.positiveCount} · общий IgE{' '}
          <span className='num'>{allergy.ige}</span> kU/L
        </p>

        <fieldset className='chips' aria-label='Группа' data-allergy-filter=''>
          <button
            type='button'
            className='chip'
            data-group=''
            aria-pressed='true'
          >
            Все
          </button>
          {groups.map((g) => (
            <button
              key={g}
              type='button'
              className='chip'
              data-group={g}
              aria-pressed='false'
            >
              {g}
            </button>
          ))}
        </fieldset>

        <ul className='bars' data-allergy-bars=''>
          {allergy.items.map((i) => (
            <li
              key={`${i.name}:${i.molecule}`}
              data-group={i.group}
              data-level={level(i.value)}
              title={`${levelLabel[level(i.value)]} уровень`}
            >
              <span className='a-name'>
                {i.name} <span className='a-mol'>{i.molecule}</span>
              </span>
              <span className='a-track'>
                <span
                  className='a-fill'
                  style={
                    {
                      width: `${Math.max(2, (i.value / max) * 100)}%`
                    } as CSSProperties
                  }
                ></span>
              </span>
              <span className='a-val'>{fmtNum(i.value)}</span>
            </li>
          ))}
        </ul>
        <p className='legend'>
          kUA/L ·<span data-level='very-high'>≥ 15 очень высокий</span>
          <span data-level='high'>5–15 высокий</span>
          <span data-level='mid'>1–5 средний</span>
          <span data-level='low'>0,3–1 низкий</span>
        </p>

        <ul className='notes'>
          {allergy.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </Fold>
    </div>
  )
}

export function setupAllergy(container: HTMLElement, signal?: AbortSignal) {
  const filter = container.querySelector<HTMLElement>('[data-allergy-filter]')
  const bars = container.querySelector<HTMLElement>('[data-allergy-bars]')
  if (filter && bars) {
    const listenerOptions = signal ? { signal } : undefined
    const buttons = Array.from(
      filter.querySelectorAll<HTMLButtonElement>('[data-group]')
    )
    for (const b of buttons) {
      b.addEventListener(
        'click',
        () => {
          const g = b.dataset.group!
          bars.toggleAttribute('data-transient-layout', !!g)
          for (const x of buttons)
            x.setAttribute('aria-pressed', String(x === b))
          bars
            .querySelectorAll<HTMLElement>('li')
            .forEach((li) => (li.hidden = !!g && li.dataset.group !== g))
        },
        listenerOptions
      )
    }
    // Поиск по сайту ведёт к строке, скрытой фильтром: «Все» (reveal в Base.astro)
    bars.addEventListener(
      'search:reveal',
      (e) => {
        if ((e.target as HTMLElement).hidden)
          buttons.find((b) => !b.dataset.group)?.click()
      },
      listenerOptions
    )
  }
}
