import { tripEndDate } from './travel'

export type TravelGroup = { id: string; title: string; trips: string[] }

type TripHeading = {
  id: string
  title: string
  from: string
  to?: string | null
  lastEventDay?: string
}

export function parseTravelGroups(source: string): TravelGroup[] | undefined {
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch {
    return
  }
  if (!Array.isArray(value)) return
  const groups: TravelGroup[] = []
  const ids = new Set<string>()
  for (const group of value as unknown[]) {
    if (!group || typeof group !== 'object') return
    const { id, title, trips } = group as Record<string, unknown>
    if (
      typeof id !== 'string' ||
      !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(id) ||
      ids.has(id) ||
      typeof title !== 'string' ||
      !title.trim() ||
      !Array.isArray(trips) ||
      !trips.every((trip): trip is string => typeof trip === 'string' && !!trip)
    )
      return
    ids.add(id)
    groups.push({ id, title: title.trim(), trips })
  }
  return groups
}

export function groupSpaceTrips<T extends TripHeading>(
  trips: T[],
  groups: TravelGroup[],
  today: string
) {
  const remaining = new Map(
    trips
      .toSorted((a, b) => b.from.localeCompare(a.from))
      .map((trip) => [trip.id, trip])
  )
  const configured = groups.flatMap(({ id, title, trips }) => {
    const list = trips.flatMap((tripId) => {
      const trip = remaining.get(tripId)
      if (!trip) return []
      remaining.delete(tripId)
      return [trip]
    })
    return list.length ? [{ id: `custom:${id}`, title, trips: list }] : []
  })
  const current: T[] = []
  const years = new Map<string, T[]>()
  for (const trip of remaining.values()) {
    if (tripEndDate(trip, trip.lastEventDay) >= today) {
      current.push(trip)
      continue
    }
    const year = trip.from.slice(0, 4)
    const list = years.get(year) ?? []
    list.push(trip)
    years.set(year, list)
  }
  if (current.length)
    configured.push({
      id: 'current',
      title: 'Текущие и ближайшие',
      trips: current.toReversed()
    })
  for (const [year, trips] of years)
    configured.push({ id: `year:${year}`, title: year, trips })
  return configured
}

function normalizeTitle(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru')
}

export function matchTravelHeading<T extends TripHeading>(
  heading: string,
  trips: T[]
): T[] {
  const label = normalizeTitle(heading)
  return trips.filter((trip) => {
    const title = normalizeTitle(trip.title)
    if (label === title) return true
    if (!label.startsWith(title)) return false
    const suffix = label.slice(title.length)
    return /^ *[·(—–-]/u.test(suffix) && suffix.includes(trip.from.slice(0, 4))
  })
}
