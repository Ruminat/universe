import {
  useId,
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type RefObject
} from 'react'
import { type Card, ExampleText, IllustrationView } from './FlashcardContent'
import type { Rating } from './FlashcardStudy'

type Swipe = {
  id: number
  x: number
  y: number
  width: number
  moved: boolean
  dragging: boolean
  lastX: number
  time: number
  speed: number
}

const tapSlop = 6
const cardControls =
  'a, button, input, select, textarea, label, summary, audio, video, [contenteditable], [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])'

function swipeDirection(x: number, y: number) {
  if (Math.abs(x) < 60 || Math.abs(x) <= Math.abs(y) * 1.35) return undefined
  return x > 0 ? 'right' : 'left'
}

export function Icon({
  name
}: {
  name: 'stack' | 'undo' | 'left' | 'chevron' | 'check' | 'hint'
}) {
  const paths = {
    undo: 'M9 5 4 10l5 5M4 10h10a5 5 0 1 1 0 10h-3',
    stack: 'm2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5',
    left: 'M20 12H4m7-7-7 7 7 7',
    chevron: 'm9 5 7 7-7 7',
    check: 'm5 12 4 4L19 6',
    hint: 'M9 17v-2a5 5 0 1 1 6 0v2m-6 0h6m-5 4h4'
  }
  return (
    <svg viewBox='0 0 24 24' aria-hidden='true'>
      <path d={paths[name]} />
    </svg>
  )
}

export function StudyCard({
  card,
  controls,
  revealed,
  hintShown,
  disabled,
  onRate,
  onFlip,
  onToggleHint
}: {
  card: Card
  controls: RefObject<HTMLDivElement | null>
  revealed: boolean
  hintShown: boolean
  disabled: boolean
  onRate: (rating: Rating) => void
  onFlip: (() => void) | undefined
  onToggleHint: () => void
}) {
  const { id, front, back, pronunciation, image, examples, hint, note } = card
  const showHint = hintShown
  const label = useId()
  const hintID = useId()
  const articleRef = useRef<HTMLElement>(null)
  const questionText = useRef<HTMLHeadingElement>(null)
  const hintText = useRef<HTMLParagraphElement>(null)
  const answerRef = useRef<HTMLDivElement>(null)
  const answerText = useRef<HTMLParagraphElement>(null)
  const gesture = useRef<Swipe | null>(null)

  useLayoutEffect(() => {
    const activeHint = showHint && !revealed ? hintText.current : null
    const face =
      activeHint ?? (revealed ? answerRef.current : articleRef.current)
    const text =
      activeHint ?? (revealed ? answerText.current : questionText.current)
    if (!face || !text) return
    const panel = controls.current?.getBoundingClientRect()
    const visibleBottom =
      panel && panel.bottom > 0
        ? Math.min(window.innerHeight, panel.top)
        : window.innerHeight
    // Leave enough room to start reading a paragraph above the sticky controls.
    const { top, height } = text.getBoundingClientRect()
    const line = Number.parseFloat(getComputedStyle(text).lineHeight)
    const previewBottom = top + Math.min(height, 3 * line)
    const visibleTop = Number.parseFloat(
      getComputedStyle(face).scrollMarginBlockStart
    )
    const article = articleRef.current?.getBoundingClientRect()
    if (
      article &&
      article.height <= visibleBottom - visibleTop &&
      article.bottom > visibleBottom
    ) {
      window.scrollBy({
        top: article.bottom - visibleBottom + 4,
        behavior: 'instant'
      })
    } else if (previewBottom > visibleBottom || top < visibleTop) {
      face.scrollIntoView({ block: 'start' })
    }
  }, [controls, revealed, showHint])

  function reset(element: HTMLElement) {
    gesture.current = null
    delete element.dataset.dragging
    delete element.dataset.direction
    delete element.dataset.speed
    element.style.transform = ''
    element.style.removeProperty('--follow')
  }

  function start(event: ReactPointerEvent<HTMLElement>) {
    if (!event.isPrimary) {
      if (gesture.current) reset(event.currentTarget)
      return
    }
    if (
      (disabled && !onFlip) ||
      gesture.current ||
      event.button !== 0 ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      (event.target as Element).closest(cardControls)
    )
      return
    const element = event.currentTarget
    const bounds = element.getBoundingClientRect()
    gesture.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      width: bounds.width,
      moved: false,
      dragging: false,
      lastX: event.clientX,
      time: event.timeStamp,
      speed: 0
    }
    if (event.pointerType !== 'mouse') {
      element.style.transformOrigin = `${event.clientX - bounds.left}px ${event.clientY - bounds.top}px`
      element.setPointerCapture(event.pointerId)
    }
  }

  function move(event: ReactPointerEvent<HTMLElement>) {
    const start = gesture.current
    if (!start || start.id !== event.pointerId) return
    const element = event.currentTarget
    const x = event.clientX - start.x
    const y = event.clientY - start.y
    if (Math.max(Math.abs(x), Math.abs(y)) >= tapSlop) start.moved = true
    if (disabled || event.pointerType === 'mouse') return
    if (!start.dragging) {
      if (!start.moved) return
      if (Math.abs(y) >= Math.abs(x)) return reset(element)
      start.dragging = true
      element.dataset.dragging = 'true'
    }

    // Keep horizontal tracking 1:1 without rendering the answer on each
    // pointer event. Dampen vertical travel and tilt about the grab point.
    const tilt = 9 * Math.tanh((x * 1.7) / start.width)
    const rise = 56 * Math.tanh(y / 88)
    element.style.transform = `translate3d(${x}px, ${rise}px, 0) rotate(${tilt}deg)`
    const direction = swipeDirection(x, y)
    if (direction !== element.dataset.direction) {
      if (direction) element.dataset.direction = direction
      else delete element.dataset.direction
    }
    start.speed =
      (event.clientX - start.lastX) / Math.max(16, event.timeStamp - start.time)
    start.lastX = event.clientX
    start.time = event.timeStamp
  }

  function end(event: ReactPointerEvent<HTMLElement>) {
    const start = gesture.current
    if (!start || start.id !== event.pointerId) return
    const element = event.currentTarget
    const x = event.clientX - start.x
    const y = event.clientY - start.y
    const result = swipeDirection(x, y)
    if (result && start.dragging && event.type === 'pointerup' && !disabled) {
      const speed = event.timeStamp - start.time < 80 ? start.speed : 0
      element.dataset.speed = String(
        Math.max(0, Math.min(2, speed * Math.sign(x)))
      )
      element.style.setProperty('--follow', `${24 * Math.tanh(y / 88)}px`)
      onRate(result === 'right' ? 'remember' : 'again')
    }
    reset(element)
    // Use pointerup for the tap. A click can still follow a swipe or a scroll.
    if (
      !onFlip ||
      event.type !== 'pointerup' ||
      event.defaultPrevented ||
      start.moved ||
      Math.max(Math.abs(x), Math.abs(y)) >= tapSlop ||
      (event.target as Element).closest(cardControls)
    )
      return
    const selection = window.getSelection()
    if (
      selection?.rangeCount &&
      !selection.isCollapsed &&
      selection.getRangeAt(0).intersectsNode(element)
    )
      return
    onFlip()
  }

  return (
    // The article handles gestures. The buttons below provide keyboard controls.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <article
      ref={articleRef}
      className='flashcard study-card'
      data-accent={card.accent}
      data-revealed={revealed}
      aria-labelledby={label}
      tabIndex={-1}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerLeave={(event) => {
        if (
          event.pointerType === 'mouse' &&
          gesture.current?.id === event.pointerId
        )
          reset(event.currentTarget)
      }}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onContextMenu={(event) => reset(event.currentTarget)}
    >
      <div
        className='flashcard-face flashcard-question'
        data-long={front.length > 72 || front.includes('\n')}
      >
        <div>
          <h3 ref={questionText} dir='auto' id={label} tabIndex={-1}>
            {front}
          </h3>
          {pronunciation && (
            <p className='flashcard-pronunciation' dir='auto'>
              {pronunciation}
            </p>
          )}
        </div>
        {image && image.side !== 'back' && (
          <IllustrationView id={id} image={image} />
        )}
      </div>
      {hint && !revealed && (
        <div className='flashcard-hint-area'>
          <button
            type='button'
            className='study-quiet'
            aria-controls={hintID}
            aria-expanded={showHint}
            aria-keyshortcuts='H'
            onClick={onToggleHint}
          >
            <Icon name='hint' />
            Подсказка
            <kbd aria-hidden='true'>H</kbd>
          </button>
          <p
            ref={hintText}
            className='flashcard-hint'
            dir='auto'
            id={hintID}
            hidden={!showHint}
          >
            {hint}
          </p>
        </div>
      )}
      {revealed && (
        <div ref={answerRef} className='flashcard-answer' tabIndex={-1}>
          <div
            className='flashcard-face'
            data-long={back.length > 96 || back.includes('\n')}
          >
            <p ref={answerText} dir='auto'>
              {back}
            </p>
            {image?.side === 'back' && (
              <IllustrationView id={id} image={image} />
            )}
          </div>
          {examples && examples.length > 0 && (
            <ul className='flashcard-examples' aria-label='Примеры предложений'>
              {examples.map((example, index) => (
                <li key={index}>
                  <p dir='auto'>
                    <ExampleText {...example} />
                  </p>
                  {example.translation && (
                    <p dir='auto'>{example.translation}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
          {note && (
            <p className='flashcard-note' dir='auto'>
              {note}
            </p>
          )}
        </div>
      )}
    </article>
  )
}
