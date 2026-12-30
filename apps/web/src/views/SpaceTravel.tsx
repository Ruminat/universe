import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import {
  createTripDetailsReader,
  type ContentSummary
} from '../lib/content-cache'
import type { SpaceSection } from '../lib/space-page-markdown'
import type { TravelGroup } from '../lib/space-travel'
import { tripEndDate } from '../lib/travel'
import { tripPreviews, TripWithDetails, type TripDetailsCache } from './Travel'
import {
  defaultTripIndex,
  orderedTrips,
  TravelYears,
  tripTiming
} from './travel-layout'

export type TravelYearsFilter = 'all' | 'upcoming' | 'past'

export type TravelSectionContent = {
  itinerary?: ReactNode
  open?: boolean
  nestedItineraries?: Map<string, ReactNode>
}

type RenderSection = (
  section: SpaceSection,
  travel?: TravelSectionContent
) => ReactNode

export function SpaceTravel({
  summary,
  showYears = 'all',
  sections,
  renderSection
}: {
  summary: ContentSummary
  showYears?: TravelYearsFilter
  pageId?: string
  sections?: SpaceSection[]
  groups?: TravelGroup[]
  renderSection?: RenderSection
}) {
  const [detailsByTrip] = useState<TripDetailsCache>(() => new Map())
  const readDetails = useMemo(() => createTripDetailsReader(summary), [summary])
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') setNow(new Date())
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [])
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((field) => String(field).padStart(2, '0'))
    .join('-')
  useLayoutEffect(() => {
    document.dispatchEvent(new Event('universe:content-ready'))
  }, [sections, showYears, summary, today])

  const allTrips = orderedTrips(tripPreviews(summary)).map((trip) => ({
    ...trip,
    timing: tripTiming(trip.from, tripEndDate(trip, trip.lastEventDay), now)
  }))

  const trips =
    showYears === 'upcoming'
      ? allTrips.filter(
          ({ timing }) => timing.when === 'now' || timing.when === 'soon'
        )
      : showYears === 'past'
        ? allTrips.filter(({ timing }) => timing.when === 'past')
        : allTrips

  const selectedId =
    showYears === 'past' || !trips.length
      ? undefined
      : trips[defaultTripIndex(trips.map(({ timing }) => timing))]?.id

  return (
    <div className='space-page-sections'>
      {trips.length > 0 ? (
        <TravelYears
          trips={trips}
          isYearActive={(list) =>
            list.some(
              ({ timing }) => timing.when === 'now' || timing.when === 'soon'
            )
          }
          renderTrip={(trip, indexInYear) => (
            <TripWithDetails
              key={trip.id}
              trip={trip}
              indexInYear={indexInYear}
              readDetails={readDetails}
              detailsByTrip={detailsByTrip}
              open={trip.id === selectedId}
              timing={trip.timing}
            />
          )}
        />
      ) : (
        <p className='meta'>
          {showYears === 'upcoming'
            ? 'Ближайших поездок пока нет.'
            : 'Поездок пока нет.'}
        </p>
      )}
      {sections &&
        renderSection &&
        sections.map((section) => renderSection(section))}
    </div>
  )
}
