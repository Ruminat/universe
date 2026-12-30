import { Fragment, type ReactNode } from 'react'
import Billing from '../widgets/Billing'
import Files from '../widgets/Files'
import type { BillingContent } from '../lib/content-types'
import type { DocumentContent } from '../lib/document-tree'
import { EmptyContent } from './content-layout'

export function generalCards(
  billing: BillingContent | null,
  documents: DocumentContent[]
) {
  const cards: {
    id: string
    data: unknown
    element: ReactNode
    setup?: (host: HTMLElement) => void
  }[] = []
  if (billing)
    cards.push({
      id: 'billing',
      data: billing,
      element: <Billing data={billing} />
    })
  if (documents.length)
    cards.push({
      id: 'files',
      data: documents,
      element: <Files documents={documents} />
    })
  const hasCards = cards.length > 0
  if (!hasCards)
    cards.push({
      id: 'empty',
      data: null,
      element: <EmptyContent page='/' />
    })
  return {
    data: [billing, documents],
    hasCards,
    cards,
    element: cards.map(({ id, element }) => (
      <Fragment key={id}>{element}</Fragment>
    ))
  }
}
