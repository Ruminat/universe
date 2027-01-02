function isoDate(time: number) {
  return new Date(time).toISOString().slice(0, 10)
}

function monthStart(month: string) {
  return Date.parse(month + '-01T00:00:00Z')
}

export function monthOf(date: string) {
  return date.slice(0, 7)
}

export function shiftMonth(month: string, offset: number) {
  const date = new Date(monthStart(month))
  date.setUTCMonth(date.getUTCMonth() + offset)
  return monthOf(date.toISOString())
}

export function shiftDate(date: string, days: number) {
  return isoDate(Date.parse(date + 'T00:00:00Z') + days * 86_400_000)
}

export function monthDates(month: string) {
  const dates: string[] = []
  for (
    let date = month + '-01';
    monthOf(date) === month;
    date = shiftDate(date, 1)
  )
    dates.push(date)
  return dates
}

// Monday is 0, as in the Russian calendar.
export function weekdayIndex(date: string) {
  return (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7
}
