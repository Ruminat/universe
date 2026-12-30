import Politics from '../widgets/Politics'
import Naming from '../widgets/Naming'
import type { RandomContent } from '../lib/content-types'

export default function Random({
  politics,
  naming
}: {
  politics: RandomContent['politics'] | null
  naming: RandomContent['naming'] | null
}) {
  return (
    <>
      {politics && <Politics data={politics} />}
      {naming && <Naming data={naming} />}
    </>
  )
}
