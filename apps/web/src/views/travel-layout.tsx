import type { ReactNode } from 'react'
import { tripEndDate } from '../lib/travel'
import './Travel.css'

export function orderedTrips<T extends { from: string }>(trips: T[]) {
  return trips.toSorted((a, b) => b.from.localeCompare(a.from))
}

export function timedTrips<
  T extends {
    from: string
    to?: string | null
    lastEventDay?: string | undefined
  }
>(trips: T[], now: Date) {
  return orderedTrips(trips).map((trip) => ({
    ...trip,
    ...tripTiming(trip.from, tripEndDate(trip, trip.lastEventDay), now)
  }))
}

export function TravelYears<T extends { from: string }>({
  trips,
  renderTrip,
  isYearActive
}: {
  trips: T[]
  renderTrip: (trip: T, indexInYear: number) => ReactNode
  isYearActive?: (trips: T[]) => boolean
}) {
  // Поездки по годам начала (trips уже отсортированы, сначала новые)
  const years: [string, typeof trips][] = []
  for (const t of trips) {
    const y = t.from.slice(0, 4)
    if (years.at(-1)?.[0] !== y) years.push([y, []])
    years.at(-1)![1].push(t)
  }
  return (
    <div className='widget-travel widget-scope'>
      {years.map(([year, list]) => {
        const active = isYearActive ? isYearActive(list) : false
        return (
          <section key={year} className='year' aria-label={year}>
            <h2
              className='year-title'
              data-active={active ? 'true' : undefined}
            >
              <span>{year}</span>
              <span className='year-count'>{list.length}</span>
            </h2>
            {list.map((trip, index) => renderTrip(trip, index))}
          </section>
        )
      })}
    </div>
  )
}

export function tripTiming(fromISO: string, toISO: string, now: Date) {
  const day = (iso?: string) => {
    if (!iso) return NaN
    const [y, m, d] = iso.split('-').map(Number)
    if (y === undefined || m === undefined || d === undefined) return NaN
    return new Date(y, m - 1, d).getTime()
  }

  const plural = (n: number, one: string, few: string, many: string) => {
    const d = n % 10,
      dd = n % 100
    return d === 1 && dd !== 11
      ? one
      : d >= 2 && d <= 4 && (dd < 10 || dd >= 20)
        ? few
        : many
  }
  const today = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime()
  const from = day(fromISO)
  if (today > day(toISO)) return { when: 'past', badge: '' }
  if (today >= from) return { when: 'now', badge: 'сейчас' }
  const n = Math.round((from - today) / 86_400_000)
  return {
    when: 'soon',
    badge: n === 1 ? 'завтра' : `через ${n} ${plural(n, 'день', 'дня', 'дней')}`
  }
}

// Trips are sorted by descending start date, including within the year groups.
export function defaultTripIndex(timings: { when: string }[]) {
  const current = timings.findLastIndex(({ when }) => when === 'now')
  if (current >= 0) return current
  const upcoming = timings.findLastIndex(({ when }) => when === 'soon')
  return Math.max(0, upcoming)
}
