import type { ReactNode, Ref } from 'react'
import Fold from '../../components/Fold'
import { SafeMarkdownLink } from '../../components/SafeMarkdownLink'
import { useCardIconPath } from '../../components/use-card-icon'
import { tripFoldKey } from '../../lib/fold-state'
import { fmtDay, fmtRangeShort } from '../../lib/format'
import { lastDay, nights, type Trip, type TripItem } from '../../lib/travel'
import { tripAppearance } from './trip-appearance'
import './Trip.css'

interface Props {
  trip: Trip
  indexInYear?: number
  open?: boolean
  headerEnd?: string
  details?: ReactNode
  tripRef?: Ref<HTMLDivElement>
  timing?: { when: string; badge: string }
}

function flightMap(label: string, stored?: string) {
  if (stored) return stored
  if (/\(AUH\)\s*$/iu.test(label))
    return 'https://yandex.com/maps/org/zayed_international_airport/161019466653/'
  return undefined
}

function RoutePlace({
  label,
  map
}: {
  label: string
  map: string | undefined
}) {
  return map ? (
    <SafeMarkdownLink className='place' href={map}>
      {label}
    </SafeMarkdownLink>
  ) : (
    label
  )
}

export default function Trip({
  trip,
  indexInYear = 0,
  open = false,
  headerEnd,
  details,
  tripRef,
  timing
}: Props) {
  const foldKey = tripFoldKey(trip.id)
  const appearance = tripAppearance(trip, indexInYear)
  const asyncIconPath = useCardIconPath(
    appearance.iconPath ? undefined : appearance.icon
  )
  const iconPath = appearance.iconPath ?? asyncIconPath
  const items = trip.items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (b.item.date ?? '').localeCompare(a.item.date ?? ''))
  const plural = (n: number, one: string, few: string, many: string) => {
    const d = n % 10
    const dd = n % 100
    return `${n} ${d === 1 && dd !== 11 ? one : d >= 2 && d <= 4 && (dd < 10 || dd >= 20) ? few : many}`
  }

  const tone: Record<TripItem['kind'], string> = {
    flight: 'blue',
    train: 'teal',
    bus: 'teal',
    ferry: 'teal',
    hotel: 'purple',
    event: 'yellow',
    other: 'muted'
  }

  const kindLabel: Record<TripItem['kind'], string> = {
    flight: 'Перелёт',
    train: 'Поезд',
    bus: 'Автобус',
    ferry: 'Паром',
    hotel: 'Жильё',
    event: 'Событие',
    other: 'Прочее'
  }
  return (
    <div className='widget-trip widget-scope'>
      <div
        className='trip'
        ref={tripRef}
        data-trip-from={trip.from}
        data-trip-to={headerEnd ?? lastDay(trip)}
        data-when={timing?.when}
      >
        <Fold
          id={foldKey}
          legacyId={
            foldKey.startsWith('travel:') ? `travel.${trip.id}` : undefined
          }
          title={trip.title}
          date={fmtRangeShort(trip.from, trip.to)}
          summary={trip.summary}
          color={appearance.color}
          iconPath={iconPath}
          open={open}
          actions={
            <span className='soon tag tag-line' data-trip-badge=''>
              {timing?.badge}
            </span>
          }
        >
          {details}
          <ul
            className='items'
            hidden={details !== undefined && !trip.items.length}
          >
            {items.map(({ item: it, index }) => (
              <li
                key={index}
                className={`item tone-${tone[it.kind]}`}
                data-search-index={index}
              >
                <span className='when'>{it.date ? fmtDay(it.date) : ''}</span>
                <span
                  className='icon'
                  title={kindLabel[it.kind]}
                  aria-hidden='true'
                >
                  {it.kind === 'flight' ? (
                    <svg viewBox='0 0 16 16' aria-hidden='true'>
                      <path
                        transform='rotate(45 8 8)'
                        d='M8 1.5c.7 0 1 .7 1 1.5v3.3l5 2.7v1.3l-5-1.3v3l1.5 1.2v1.1L8 13.6l-2.5.7v-1.1L7 12V9L2 10.3V9l5-2.7V3c0-.8.3-1.5 1-1.5z'
                      />
                    </svg>
                  ) : it.kind === 'hotel' ? (
                    <svg viewBox='0 0 16 16' aria-hidden='true'>
                      <path d='M2 4v9M2 10h12v3M14 10V8.5A1.5 1.5 0 0 0 12.5 7H7v3' />
                      <circle cx='4.5' cy='8' r='1.2' />
                    </svg>
                  ) : it.kind === 'event' ? (
                    <svg viewBox='0 0 16 16' aria-hidden='true'>
                      <path d='M2.5 5.5V4h11v1.5a1.5 1.5 0 0 0 0 3V12h-11V8.5a1.5 1.5 0 0 0 0-3zM9.5 4v8' />
                    </svg>
                  ) : it.kind === 'other' ? (
                    <svg viewBox='0 0 16 16' aria-hidden='true'>
                      <path d='M4 2.5h5.5L12 5v8.5H4zM9.5 2.5V5H12M6 8h4M6 10.5h4' />
                    </svg>
                  ) : (
                    <svg viewBox='0 0 16 16' aria-hidden='true'>
                      <rect x='4' y='2.5' width='8' height='9' rx='2' />
                      <path d='M4 8h8M5.5 14l1-2.5M10.5 14l-1-2.5' />
                    </svg>
                  )}
                </span>
                <div className='what'>
                  {it.kind === 'hotel' ? (
                    <>
                      <div className='main'>
                        <span className='name'>
                          {it.map ? (
                            <SafeMarkdownLink className='place' href={it.map}>
                              {it.name}
                            </SafeMarkdownLink>
                          ) : (
                            it.name
                          )}
                        </span>
                        <span className='side'>
                          {plural(
                            nights(it.date, it.to),
                            'ночь',
                            'ночи',
                            'ночей'
                          )}
                          , до {fmtDay(it.to)}
                        </span>
                      </div>
                      {(it.city || it.note) && (
                        <div className='sub'>
                          {[it.city, it.note].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </>
                  ) : it.kind === 'event' ? (
                    <>
                      <div className='main'>
                        <span className='name'>
                          {it.map ? (
                            <SafeMarkdownLink className='place' href={it.map}>
                              {it.name}
                            </SafeMarkdownLink>
                          ) : (
                            it.name
                          )}
                        </span>
                        {it.time && <span className='side'>{it.time}</span>}
                      </div>
                      {(it.city || it.note) && (
                        <div className='sub'>
                          {[it.city, it.note].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </>
                  ) : it.kind === 'other' ? (
                    <>
                      <div className='main'>
                        <span className='name'>
                          {it.map ? (
                            <SafeMarkdownLink className='place' href={it.map}>
                              {it.title}
                            </SafeMarkdownLink>
                          ) : (
                            it.title
                          )}
                        </span>
                      </div>
                      {it.note && <div className='sub'>{it.note}</div>}
                    </>
                  ) : (
                    <>
                      <div className='main'>
                        <span className='name'>
                          <RoutePlace
                            label={it.from}
                            map={
                              it.kind === 'flight'
                                ? flightMap(it.from, it.fromMap)
                                : it.fromMap
                            }
                          />{' '}
                          <span className='arrow'>→</span>{' '}
                          <RoutePlace
                            label={it.to}
                            map={
                              it.kind === 'flight'
                                ? flightMap(it.to, it.toMap)
                                : it.toMap
                            }
                          />
                        </span>
                        {(it.dep || it.arr) && (
                          <span className='side'>
                            {it.dep && it.arr ? (
                              <>
                                {it.dep} <span className='arrow'>→</span>{' '}
                                {it.arr}
                              </>
                            ) : it.dep ? (
                              `в ${it.dep}`
                            ) : (
                              `прибытие ${it.arr}`
                            )}
                            {it.arrDate && it.arrDate !== it.date && (
                              <span className='next'>
                                {' '}
                                {fmtDay(it.arrDate)}
                              </span>
                            )}
                          </span>
                        )}
                      </div>
                      {(it.carrier || it.number || it.note) && (
                        <div className='sub'>
                          {[it.carrier, it.number, it.note]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </>
                  )}
                  {(it.kind === 'flight' || it.kind === 'hotel') &&
                    it.documents?.map(({ label, url }) => (
                      <div className='sub' key={url}>
                        <SafeMarkdownLink className='place' href={url}>
                          {label}
                        </SafeMarkdownLink>
                      </div>
                    ))}
                </div>
              </li>
            ))}
          </ul>
          {trip.drive && (
            <p className='footnote'>
              <SafeMarkdownLink href={trip.drive}>
                Документы на Google Drive
              </SafeMarkdownLink>
            </p>
          )}
        </Fold>
      </div>
    </div>
  )
}
