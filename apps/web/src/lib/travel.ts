import type { CardColor } from './card-appearance'

// Перелёт, поезд, автобус, паром — один отрезок пути
export interface Leg {
  kind: 'flight' | 'train' | 'bus' | 'ferry'
  date: string
  from: string
  to: string
  dep?: string
  arr?: string
  arrDate?: string
  fromMap?: string // ссылка на место отправления на карте
  toMap?: string // и прибытия
  documents?: { label: string; url: string }[]
  carrier?: string
  number?: string
  note?: string
}

export interface Stay {
  kind: 'hotel'
  date: string // заезд
  to: string // выезд
  name: string
  documents?: Leg['documents']
  city?: string
  note?: string
  map?: string // ссылка на место на карте (Google Maps, иначе Яндекс Карты)
}

export interface Event {
  kind: 'event'
  date: string
  time?: string
  name: string
  city?: string
  note?: string
  map?: string // ссылка на место на карте (Google Maps, иначе Яндекс Карты)
}

export interface Other {
  kind: 'other'
  date?: string
  title: string
  note?: string
  map?: string // ссылка на место на карте (Google Maps, иначе Яндекс Карты)
}

export type TripItem = Leg | Stay | Event | Other

export interface Trip {
  id: string
  title: string
  from: string
  to: string | null
  summary: string
  drive?: string // папка поездки на Google Drive
  color?: CardColor
  icon?: string
  items: TripItem[]
}

export function tripEndDate(
  { from, to }: { from: string; to?: string | null },
  lastEventDay?: string
): string {
  return to || (lastEventDay && lastEventDay > from ? lastEventDay : from)
}

// Последний день поездки: конец из данных, а если он не известен — самая поздняя дата в её пунктах
export function lastDay(trip: Trip): string {
  if (trip.to) return trip.to
  const dates = trip.items.flatMap((it) => [
    it.date,
    'arrDate' in it ? it.arrDate : undefined,
    it.kind === 'hotel' ? it.to : undefined
  ])
  return dates.reduce<string>((max, d) => (d && d > max ? d : max), trip.from)
}

export function nights(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
}
