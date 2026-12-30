import Fold from '../../components/Fold'
import { fmtDate } from '../../lib/format'
import type { MedicineTimeline } from '../../lib/content-types'
import type { CSSProperties } from 'react'
import './Timeline.css'

export default function Timeline({ data }: { data: MedicineTimeline }) {
  const topics = Object.fromEntries(data.topics.map((t) => [t.id, t]))
  // Новые события сверху
  const events = [...data.timeline].sort((a, b) => b.date.localeCompare(a.date))
  const years = [...new Set(events.map((e) => e.date.slice(0, 4)))]
  const documents = new Map(data.newDriveDocuments.map((d) => [d.name, d.url]))
  const documentUrl = (e: (typeof data.timeline)[number]) =>
    'document' in e ? documents.get(e.document) : undefined
  return (
    <div className='widget-timeline widget-scope'>
      <Fold
        id='med.history'
        anchor='med-timeline'
        title='История здоровья'
        summary='Приёмы, обследования и анализы · новые сверху'
        count={events.length}
        color='plain'
        open
      >
        <p className='meta'>
          Записи по дате: от последних к ранним. У недавних обследований есть
          ссылки на оригиналы.
        </p>
        <fieldset
          className='chips'
          aria-label='Фильтр по теме'
          data-tl-filter=''
        >
          <button
            type='button'
            className='chip chip-all'
            data-topic='all'
            aria-pressed='true'
          >
            Все
          </button>
          {data.topics.map((t) => (
            <button
              type='button'
              className='chip'
              key={t.id}
              data-topic={t.id}
              aria-pressed='false'
              style={{ '--chip': `var(--tok-${t.color})` } as CSSProperties}
            >
              {t.title}
            </button>
          ))}
        </fieldset>

        <div className='tl' data-tl=''>
          {years.map((y) => (
            <section key={y} className='year' data-year={y}>
              <h3 className='y'>{y}</h3>
              <ol className='events'>
                {events
                  .filter((e) => e.date.startsWith(y))
                  .map((e) => (
                    <li
                      key={`${e.date}:${e.title}`}
                      className='ev'
                      data-topic={e.topic}
                      style={
                        {
                          '--c': `var(--tok-${topics[e.topic]?.color ?? 'muted'})`
                        } as CSSProperties
                      }
                    >
                      <span className='ev-date'>
                        {'approx' in e && e.approx
                          ? fmtDate(e.date).replace(/^\d+ /, '')
                          : fmtDate(e.date).replace(/ \d{4}$/, '')}
                      </span>
                      <div className='ev-body'>
                        <span className='ev-title'>{e.title}</span>
                        <span className='ev-place'>
                          {topics[e.topic]?.title}
                          {e.place && ` · ${e.place}`}
                        </span>
                        <span className='ev-text'>{e.text}</span>
                        {e.followup === 'recentCare' && data.recentCare && (
                          <div className='ev-followup'>
                            <strong>Дальнейшие действия</strong>
                            {data.recentCare.followup.map((item) => (
                              <p key={item}>{item}</p>
                            ))}
                          </div>
                        )}
                        {documentUrl(e) && (
                          <a
                            className='ev-doc'
                            href={documentUrl(e)}
                            target='_blank'
                            rel='noopener noreferrer'
                          >
                            Открыть документ · PDF
                          </a>
                        )}
                      </div>
                    </li>
                  ))}
              </ol>
            </section>
          ))}
        </div>
      </Fold>
    </div>
  )
}

export function setupTimeline(container: HTMLElement, signal?: AbortSignal) {
  const filter = container.querySelector<HTMLElement>('[data-tl-filter]')
  const tl = container.querySelector<HTMLElement>('[data-tl]')
  if (filter && tl) {
    const listenerOptions = signal ? { signal } : undefined
    const buttons = Array.from(
      filter.querySelectorAll<HTMLButtonElement>('[data-topic]')
    )
    let selected = 'all'
    const setTopic = (topic: string) => {
      selected = topic
      tl.toggleAttribute('data-transient-layout', topic !== 'all')
      for (const button of buttons)
        button.setAttribute(
          'aria-pressed',
          String(button.dataset.topic === topic)
        )
      tl.querySelectorAll<HTMLElement>('.ev').forEach((event) => {
        event.hidden = topic !== 'all' && event.dataset.topic !== topic
      })
      tl.querySelectorAll<HTMLElement>('.year').forEach((year) => {
        year.hidden = !year.querySelector('.ev:not([hidden])')
      })
    }
    for (const button of buttons) {
      button.addEventListener(
        'click',
        () => {
          const topic = button.dataset.topic!
          setTopic(selected === topic && topic !== 'all' ? 'all' : topic)
        },
        listenerOptions
      )
    }
    tl.addEventListener(
      'search:reveal',
      (event) => {
        if ((event.target as HTMLElement).closest('[hidden]')) setTopic('all')
      },
      listenerOptions
    )
  }
}
