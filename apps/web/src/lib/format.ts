const MONTHS = [
  'янв',
  'фев',
  'мар',
  'апр',
  'мая',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек'
]

function parts(iso: string): [number, number, number] | null {
  const [y, m, d] = iso.split('-').map(Number)
  if (!y || !m || !d || m > 12 || d > 31) return null
  return [y, m, d]
}

// '2025-09-17' → '17 сен 2025'
export function fmtDate(iso: string): string {
  const date = parts(iso)
  if (!date) return iso
  const [y, m, d] = date
  return `${d} ${MONTHS[m - 1]} ${y}`
}

// 2.5 → '2,5'
export function fmtNum(n: number): string {
  return String(n).replace('.', ',')
}

const MONTHS_NOM = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек'
]

// Неполная дата: '2025-09-17' → '17 сен 2025', '2025-09' → 'сен 2025', '2025' → '2025'
export function fmtPartialDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  if (d) return fmtDate(iso)
  if (m) return `${MONTHS_NOM[m - 1]} ${y}`
  return String(y)
}

// '2025-09-17' → '17 сен'
export function fmtDay(iso: string): string {
  const date = parts(iso)
  if (!date) return iso
  const [, m, d] = date
  return `${d} ${MONTHS[m - 1]}`
}

// Короткий промежуток для заголовка: '10–12 июл', '20 сен – 11 окт', '28 дек 2025 – 3 янв 2026';
// без конца — 'с 22 ноя'. Год — только если промежуток переходит через год (обычно его даёт подзаголовок года)
export function fmtRangeShort(from: string, to?: string | null): string {
  const start = parts(from)
  if (!start) return from
  const [y1, m1, d1] = start
  if (!to || to === from) return `${to ? '' : 'с '}${d1} ${MONTHS[m1 - 1]}`
  const end = parts(to)
  if (!end) return `${fmtDate(from)} – ${to}`
  const [y2, m2, d2] = end
  if (y1 !== y2)
    return `${d1} ${MONTHS[m1 - 1]} ${y1} – ${d2} ${MONTHS[m2 - 1]} ${y2}`
  if (m1 !== m2) return `${d1} ${MONTHS[m1 - 1]} – ${d2} ${MONTHS[m2 - 1]}`
  return `${d1}–${d2} ${MONTHS[m2 - 1]}`
}
