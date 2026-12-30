import type { CSSProperties, ReactNode } from 'react'
import type { FoldState } from '../lib/fold-state'
import './content-layout.css'
import emptyIllustration from '../assets/content-empty-112.webp'
import emptyIllustration3x from '../assets/content-empty-336.webp'
import type { ContentSummary, Page } from '../lib/content-cache'
import type { CardLayout } from './card-layout'

const emptyHeading: Record<Page, string> = {
  '/': 'Страниц пока нет',
  '/flashcards/': 'Карточек пока нет'
}

export function EmptyContent({ page }: { page: Page }) {
  return (
    <section className='content-empty'>
      <img
        src={emptyIllustration.src}
        srcSet={`${emptyIllustration3x.src} 3x`}
        width={112}
        height={112}
        alt=''
      />
      <h2>{emptyHeading[page]}</h2>
    </section>
  )
}

export function SkeletonCard({
  open,
  id,
  style
}: {
  open: boolean
  id?: string
  style?: CSSProperties
}) {
  return (
    <div
      className='fold fold-l1 content-card-placeholder'
      data-open={open}
      data-card-id={id}
      aria-hidden='true'
      style={style}
    >
      <div className='fold-head'>
        <i />
        <span>
          <i />
          <i />
        </span>
      </div>
      {open && (
        <div className='placeholder-body'>
          <i />
          <i />
          <i />
        </div>
      )}
    </div>
  )
}

export function CardLoading({
  label,
  open = false
}: {
  label: string
  open?: boolean
}) {
  return (
    <div>
      <output className='sr-only'>{label}</output>
      <SkeletonCard open={open} />
    </div>
  )
}

export function MeasuredSkeleton({ layout }: { layout: CardLayout }) {
  return (
    <div className='measured-skeleton' style={{ height: layout.height }}>
      {layout.cards.map(({ id, open, x, y, width, height }) => (
        <SkeletonCard
          key={id}
          id={id}
          open={open}
          style={{ left: x, top: y, width, height }}
        />
      ))}
    </div>
  )
}

export function hasCompactHeaders(_page: Page) {
  return false
}

export function ContentSkeleton(_props: {
  page: Page
  summary: ContentSummary
  now: Date
  folds?: FoldState | undefined
}): ReactNode {
  return null
}
