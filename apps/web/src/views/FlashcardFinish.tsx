import {
  useEffect,
  useId,
  useRef,
  type CSSProperties,
  type ReactNode,
  type RefObject
} from 'react'
import type { StudyMode } from '../lib/flashcard-storage'
import { sessionResult, type Answer } from './FlashcardAnswers'
import { launchConfetti } from './FlashcardConfetti'
import { newBatch } from './FlashcardStudy'
import { Icon } from './FlashcardStudyCard'

function FinishRing({ percent, total }: { percent: number; total: number }) {
  const ring = useRef<SVGSVGElement>(null)

  useEffect(() => {
    if (!ring.current) return undefined
    return launchConfetti(ring.current, 50 + 2 * Math.min(40, total))
  }, [total])

  return (
    <svg
      ref={ring}
      className='study-finish-ring'
      viewBox='0 0 96 96'
      aria-hidden='true'
      style={{ '--percent': percent } as CSSProperties}
    >
      <circle className='study-finish-track' cx='48' cy='48' r='42' />
      {percent > 0 && (
        <circle
          className='study-finish-share'
          cx='48'
          cy='48'
          r='42'
          pathLength='100'
        />
      )}
      <path
        className='study-finish-check'
        d='m31 49 12 12 23-25'
        pathLength='100'
      />
    </svg>
  )
}

// Appears with the last answer, before the server confirms it. Everything
// that changes during synchronization stays in the status below the buttons,
// so the results never move.
export function FlashcardFinish({
  answers,
  skipped,
  mode,
  practiceCount,
  onPractice,
  complete,
  status,
  undoButton,
  backButton,
  onBack,
  onContinueNew,
  canContinue,
  onContinue
}: {
  answers: Answer[]
  skipped: number
  mode: StudyMode
  practiceCount: number
  onPractice: () => void
  complete: boolean
  status: ReactNode
  undoButton: ReactNode
  backButton: RefObject<HTMLButtonElement | null>
  onBack: () => void
  onContinueNew: () => void
  canContinue: boolean
  onContinue: () => void
}) {
  const title = useId()
  const { percent, best, recovered, praise } = sessionResult(answers)
  return (
    <div className='study-empty study-finish'>
      <FinishRing percent={percent} total={answers.length} />
      <h3 id={title}>Занятие завершено</h3>
      <p className='study-finish-praise'>{praise}</p>
      <p>Ответов за занятие · {answers.length}</p>
      <dl className='study-finish-stats'>
        <div>
          <dt>Помню</dt>
          <dd>{percent}%</dd>
        </div>
        <div>
          <dt>Лучшая серия</dt>
          <dd>{best}</dd>
        </div>
        {recovered > 0 && (
          <div>
            <dt>Вспомнилось</dt>
            <dd>{recovered}</dd>
          </div>
        )}
      </dl>
      {skipped > 0 && <p>Осталось новых карточек · {skipped}</p>}
      <div className='study-empty-actions'>
        {mode === 'practice' && (
          <button type='button' disabled={!complete} onClick={onPractice}>
            Ещё раунд · {practiceCount}
          </button>
        )}
        {skipped > 0 && (
          <button type='button' disabled={!complete} onClick={onContinueNew}>
            {mode === 'review' ? 'Взять новые' : 'Ещё новых'} ·{' '}
            {Math.min(skipped, newBatch)}
          </button>
        )}
        {canContinue && (
          <button type='button' disabled={!complete} onClick={onContinue}>
            Продолжить занятие
          </button>
        )}
        <button
          ref={backButton}
          type='button'
          className='study-primary'
          aria-describedby={title}
          onKeyDown={(event) => {
            // Holding Enter on the last rating must not skip the results.
            if (event.repeat) event.preventDefault()
          }}
          onClick={onBack}
        >
          <Icon name='left' />К колодам
        </button>
      </div>
      {undoButton}
      <div className='study-finish-status'>{status}</div>
    </div>
  )
}
