import { useEffect, useMemo, useRef, useState } from 'react'
import {
  createTripDetailsReader,
  isTripHeader,
  type ContentSummary,
  type TripHeader
} from '../lib/content-cache'
import { tripFoldKey } from '../lib/fold-state'
import TripCard from '../widgets/travel/Trip'
import { tripEndDate, type Trip } from '../lib/travel'
import { createContentLoader } from './content-loading'
import { cardLayoutDay } from './card-layout'
import {
  defaultTripIndex,
  orderedTrips,
  tripTiming,
  TravelYears
} from './travel-layout'

export default function Travel({ trips }: { trips: Trip[] }) {
  return (
    <TravelYears
      trips={orderedTrips(trips)}
      renderTrip={(trip, indexInYear) => (
        <TripCard trip={trip} indexInYear={indexInYear} key={trip.id} />
      )}
    />
  )
}

export type TripPreview = TripHeader & {
  id: string
  to: string | null
  lastEventDay: string
  version: string
}
export type TripDetailsCache = Map<string, { version: string; trip: Trip }>

export function tripPreviews(summary: ContentSummary) {
  const cards = summary.trip?.items ?? []
  const eventsByTrip = new Map<string, [string, string][]>()
  for (const { id, version, tripId } of summary.event?.items ?? []) {
    if (typeof tripId !== 'string' || !tripId) continue
    const events = eventsByTrip.get(tripId) ?? []
    events.push([id, version])
    eventsByTrip.set(tripId, events)
  }
  const previews: TripPreview[] = []
  for (const { id, version, header, lastEventDay } of cards) {
    if (!isTripHeader(header)) continue
    previews.push({
      id,
      ...header,
      to: header.to ?? null,
      lastEventDay: lastEventDay ?? header.from,
      version: JSON.stringify([version, eventsByTrip.get(id) ?? []])
    })
  }
  return previews
}

export function TravelPreviews({
  trips,
  summary,
  detailsByTrip
}: {
  trips: TripPreview[]
  summary: ContentSummary
  detailsByTrip: TripDetailsCache
}) {
  const readDetails = useMemo(() => createTripDetailsReader(summary), [summary])
  return (
    <TravelYears
      trips={orderedTrips(trips)}
      renderTrip={(trip, indexInYear) => (
        <TripWithDetails
          key={trip.id}
          trip={trip}
          indexInYear={indexInYear}
          readDetails={readDetails}
          detailsByTrip={detailsByTrip}
        />
      )}
    />
  )
}

function findsTripItem(id: string) {
  const encoded = /^#find=([^/]+)\/\d+$/.exec(location.hash)?.[1]
  if (!encoded) return false
  try {
    const target = decodeURIComponent(encoded)
    return target === tripFoldKey(id) || target === `travel.${id}`
  } catch {
    return false
  }
}

export function TripWithDetails({
  trip,
  indexInYear = 0,
  readDetails,
  detailsByTrip,
  open,
  timing,
  title
}: {
  trip: TripPreview
  indexInYear?: number
  readDetails: ReturnType<typeof createTripDetailsReader>
  detailsByTrip: TripDetailsCache
  open?: boolean
  timing?: ReturnType<typeof tripTiming>
  title?: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const [details, setDetails] = useState(() => detailsByTrip.get(trip.id))
  const current = details?.version === trip.version
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const fold = host.current?.querySelector<HTMLElement>('[data-fold]')
    if (!fold || current) return
    const parents: HTMLElement[] = []
    for (
      let parent = fold.parentElement?.closest<HTMLElement>('[data-fold]');
      parent;
      parent = parent.parentElement?.closest<HTMLElement>('[data-fold]')
    )
      parents.push(parent)
    let active = true
    const loader = createContentLoader(
      async (signal) => {
        try {
          const data = await readDetails(trip.id, signal)
          signal.throwIfAborted()
          const loaded = { trip: data, version: trip.version }
          detailsByTrip.set(trip.id, loaded)
          setDetails(loaded)
        } catch (error) {
          if (signal.aborted) throw error
          host.current?.dispatchEvent(
            new CustomEvent('universe:trip-read-error', {
              bubbles: true,
              detail: error
            })
          )
          throw error
        }
      },
      () => {},
      (state) => {
        if (active)
          setFailed(['error', 'offline', 'login'].includes(state.kind))
      },
      () => true
    )
    let opened = false
    function load() {
      if (
        opened ||
        fold?.dataset.open !== 'true' ||
        parents.some((parent) => parent.dataset.open !== 'true')
      )
        return
      opened = true
      loader.refresh()
    }
    const observer = new MutationObserver(load)
    for (const target of [fold, ...parents])
      observer.observe(target, {
        attributes: true,
        attributeFilter: ['data-open']
      })
    load()
    const reconnect = () => {
      if (opened) loader.refresh()
    }
    window.addEventListener('online', reconnect)
    return () => {
      active = false
      loader.pause()
      observer.disconnect()
      window.removeEventListener('online', reconnect)
    }
  }, [attempt, current, detailsByTrip, readDetails, trip.id, trip.version])
  useEffect(() => {
    if (current && findsTripItem(trip.id))
      document.dispatchEvent(new Event('universe:content-ready'))
  }, [current, trip.id])
  return (
    <TripCard
      trip={{
        ...details?.trip,
        ...trip,
        title: title ?? trip.title,
        items: details?.trip.items ?? []
      }}
      indexInYear={indexInYear}
      tripRef={host}
      open={open ?? false}
      {...(timing && { timing })}
      headerEnd={tripEndDate(trip, trip.lastEventDay)}
      details={
        current ? undefined : (
          <div className='meta' data-trip-details-pending>
            {details && <output>Показаны ранее загруженные события.</output>}
            {failed ? (
              <button
                className='chip'
                type='button'
                onClick={() => {
                  setFailed(false)
                  setAttempt((previous) => previous + 1)
                }}
              >
                Повторить загрузку поездки
              </button>
            ) : (
              !details && <output>Загружаем события поездки.</output>
            )}
          </div>
        )
      }
    />
  )
}

export function setupTravel(container: HTMLElement, signal: AbortSignal) {
  const trips = Array.from(
    container.querySelectorAll<HTMLElement>('.trip')
  ).filter((el) => el instanceof HTMLElement)
  if (!trips.length) return
  // Бирки и прошедшие поездки; возвращает поездку, которую раскрыть по умолчанию
  const mark = () => {
    const now = new Date()
    const timings = trips.map((trip) => {
      const timing = tripTiming(
        trip.dataset.tripFrom ?? '',
        trip.dataset.tripTo ?? '',
        now
      )
      const badge = trip.querySelector('[data-trip-badge]')
      if (badge) badge.textContent = timing.badge
      trip.dataset.when = timing.when
      return timing
    })
    return trips[defaultTripIndex(timings)]
  }
  const pick = mark()
  if (trips.some((trip) => trip.dataset.when !== 'past'))
    container.dataset.travelLayoutDay = cardLayoutDay()
  // Вкладка могла пролежать открытой до следующего дня
  document.addEventListener(
    'visibilitychange',
    () => document.visibilityState === 'visible' && mark(),
    { signal }
  )
  window.addEventListener('pageshow', (e) => e.persisted && mark(), { signal })
  for (const t of trips) {
    const fold = t.querySelector('[data-fold]')
    if (!(fold instanceof HTMLElement)) continue
    fold.dataset.foldDefault = String(t === pick)
    fold.dataset.open = String(t === pick)
    fold
      .querySelector(':scope > .fold-head')
      ?.setAttribute('aria-expanded', String(t === pick))
  }
}
