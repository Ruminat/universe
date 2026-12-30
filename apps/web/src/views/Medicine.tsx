import { useEffect, useRef } from 'react'
import Kidney from '../widgets/medicine/Kidney'
import Labs, { setupLabs } from '../widgets/medicine/Labs'
import Gi from '../widgets/medicine/Gi'
import Allergy, { setupAllergy } from '../widgets/medicine/Allergy'
import Meds from '../widgets/medicine/Meds'
import Thirst from '../widgets/medicine/Thirst'
import Teeth from '../widgets/medicine/Teeth'
import Insurance from '../widgets/medicine/Insurance'
import Timeline, { setupTimeline } from '../widgets/medicine/Timeline'
import Sources from '../widgets/medicine/Sources'
import type { MedicineContent } from '../lib/content-types'
import {
  MedicineDetailsHeading,
  MedicineReferenceHeading
} from './medicine-headings'

export type MedicineView = 'full' | 'timeline' | 'topics' | 'reference'

export default function Medicine({
  data,
  view = 'full'
}: {
  data: MedicineContent
  view?: MedicineView
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const controller = new AbortController()
    setupMedicine(host, controller.signal)
    return () => controller.abort()
  }, [data, view])

  const latest = (dates: string[]) => [...dates].sort().at(-1) ?? ''
  const details = [
    { date: data.recentCare.date, Widget: Meds },
    {
      date: latest(
        data.timeline.filter((e) => e.topic === 'kidney').map((e) => e.date)
      ),
      Widget: Kidney
    },
    { date: latest(data.teeth.map((e) => e.date)), Widget: Teeth },
    {
      date: latest(
        data.timeline.filter((e) => e.topic === 'gi').map((e) => e.date)
      ),
      Widget: Gi
    },
    { date: latest(data.labDates.map((e) => e.key)), Widget: Labs },
    { date: latest(data.thirst.days.map((e) => e.date)), Widget: Thirst },
    { date: data.allergy.date, Widget: Allergy }
  ].sort((a, b) => b.date.localeCompare(a.date))

  return (
    <div className='widget-medicine widget-scope' ref={hostRef}>
      {(view === 'full' || view === 'timeline') && <Timeline data={data} />}

      {view === 'full' && <MedicineDetailsHeading />}
      {(view === 'full' || view === 'topics') &&
        details.map(({ Widget }) => <Widget key={Widget.name} data={data} />)}

      {view === 'full' && <MedicineReferenceHeading />}
      {(view === 'full' || view === 'reference') && (
        <>
          <Insurance data={data} />
          <Sources data={data} />
        </>
      )}
    </div>
  )
}

export { Timeline }

export function setupMedicine(host: HTMLElement, signal?: AbortSignal) {
  setupTimeline(host, signal)
  setupLabs(host, signal)
  setupAllergy(host, signal)
}
