import type { Props as FoldProps } from '../components/Fold'

type Color = NonNullable<FoldProps['color']>
type Link = { name: string; url: string; date?: string }
type LabValue = number | { v: number; lo?: number; hi?: number }

export interface MedicineContent {
  recentCare: {
    date: string
    doctor: string
    prescription: string
    followup: string[]
  }
  newDriveDocuments: Link[]
  kidney: {
    studies: {
      date: string
      kind: string
      place: string
      size: number | null
      dims: string
      bosniak: string
      adrenal: number
      adrenalDims: string
      note: string
    }[]
    consults: {
      id: string
      date: string
      who: string
      place: string
      diagnosis: string
      plan: string[]
    }[]
    other: string[]
  }
  labDates: { key: string; label: string; lab: string }[]
  labCategories: { id: string; title: string }[]
  labs: {
    id: string
    cat: string
    name: string
    unit: string
    lo?: number
    hi?: number
    note?: string
    text?: string
    values: Record<string, LabValue>
  }[]
  otherTests: { date: string; name: string; result: string }[]
  gi: {
    diagnoses: { code: string; text: string }[]
    complaints: string
    stool: { name: string; a: string; b: string; bad: boolean }[]
    stoolDates: string[]
    diet: string
  }
  allergy: {
    date: string
    test: string
    ige: number
    positiveCount: number
    items: { name: string; molecule: string; value: number; group: string }[]
    notes: string[]
  }
  meds: {
    date: string
    doctor: string
    items: { name: string; dose: string; duration: string; ongoing: boolean }[]
    lifestyle: string[]
    risks: string[]
  }
  thirst: {
    summary: string
    days: {
      date: string
      total: number
      night: number
      entries: [string, number][]
    }[]
  }
  teeth: { date: string; what: string; how: string }[]
  insurance: {
    current: {
      company: string
      via: string
      from: string
      to: string
      city: string
      phones: { label: string; value: string }[]
      covers: string[]
      accident: string
    }
    previous: string
  }
  timeline: {
    date: string
    topic: string
    title: string
    place: string
    text: string
    approx?: boolean
    document?: string
    followup?: string
  }[]
  topics: { id: string; title: string; color: Color }[]
  files: { id: string; folder: string; items: string[] }[]
}

export interface BillingContent {
  summary?: string
  note?: string
  source?: string
  fields: { label: string; value: string }[]
  oneLine?: string
  local?: string
}

export interface CatalogContent {
  id: string
  title: string
  entries: {
    id: string
    title: string
    summary?: string
    specs?: { label: string; value: string }[]
    note?: string
    source?: { label: string; url: string }
  }[]
}

export interface NamingContent {
  rules: { title: string; text: string; ex?: string[] }[]
  examples: { bad: string; good: string }[]
}

export interface PoliticsContent {
  label?: string
  summary?: string
  principle?: string
  compass?: { economic: number; social: number }
  updated?: string
  sections: {
    id: string
    title: string
    summary: string
    color: Color
    items: { topic: string; position: string }[]
  }[]
}

export type MedicineTimeline = Pick<
  MedicineContent,
  'topics' | 'timeline' | 'newDriveDocuments'
> &
  Partial<Pick<MedicineContent, 'recentCare'>>

export interface RandomContent {
  politics: PoliticsContent
  naming: NamingContent
}
