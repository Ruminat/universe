import type { StudyMode } from '../lib/flashcard-storage'
import type { FlashcardActivity } from '../lib/flashcard-activity-api'
import { useRef, type MouseEvent, type ReactNode, type RefObject } from 'react'
import {
  dateLabel,
  intervalLabel,
  practiceBatch,
  today,
  type FlashcardStudy,
  type Rating,
  type ReviewCard
} from './FlashcardStudy'
import { Icon, StudyCard } from './FlashcardStudyCard'
import type { Answer } from './FlashcardAnswers'
import { FlashcardDeleteButton } from './FlashcardDelete'
import { FlashcardCheer } from './FlashcardCheer'
import { FlashcardFinish } from './FlashcardFinish'

function NextReview({ dueAt, now }: { dueAt: string; now: string }) {
  const date = new Date(dueAt)
  const remaining = date.getTime() - Date.parse(now)
  return (
    <p>
      Следующее повторение{' '}
      {remaining > 0 && remaining <= 60_000 && 'в течение минуты · '}
      <time dateTime={dueAt}>{dateLabel.format(date)}</time>
    </p>
  )
}

export function FlashcardSession({
  mode,
  onPractice,
  deck,
  card,
  remaining,
  skipped,
  answers,
  activity,
  activityStatus,
  activityPending,
  studyRoundId,
  roundId,
  shownRewards,
  data,
  revealed,
  hintShown,
  ratingDisabled,
  deleteDisabled,
  busy,
  pending,
  full,
  complete,
  finishSchedule,
  saving,
  retrySend,
  undoButton,
  heading,
  completion,
  finishButton,
  revealButton,
  onBack,
  onRate,
  onFlip,
  onToggleHint,
  onDelete,
  onRatingPointerDown,
  onRatingClickCapture,
  onContinueNew,
  onContinue
}: {
  mode: StudyMode
  onPractice: () => void
  deck: string
  card: ReviewCard | undefined
  remaining: number
  skipped: number
  answers: Answer[]
  activity?: FlashcardActivity | { started: false } | undefined
  activityStatus?: 'loading' | 'ready' | 'error'
  activityPending?: boolean
  studyRoundId: string | undefined
  roundId?: string | undefined
  shownRewards: RefObject<Set<string>>
  data: FlashcardStudy
  revealed: boolean
  hintShown: boolean
  ratingDisabled: boolean
  deleteDisabled: boolean
  busy: boolean
  pending: { rating: Rating | 'undo' } | null
  full: boolean
  complete: boolean
  finishSchedule:
    { now: string; nextDueAt: string | undefined; hasDue: boolean } | undefined
  saving: ReactNode
  retrySend: ReactNode
  undoButton: ReactNode
  heading: RefObject<HTMLHeadingElement | null>
  completion: RefObject<HTMLHeadingElement | null>
  finishButton: RefObject<HTMLButtonElement | null>
  revealButton: RefObject<HTMLButtonElement | null>
  onBack: () => void
  onRate: (rating: Rating) => void
  onFlip: () => void
  onToggleHint: () => void
  onDelete: () => void
  onRatingPointerDown: () => void
  onRatingClickCapture: (event: MouseEvent<HTMLFieldSetElement>) => void
  onContinueNew: () => void
  onContinue: () => void
}) {
  const practice = mode === 'practice'
  const controls = useRef<HTMLDivElement>(null)
  const celebrated = useRef<string | undefined>(undefined)
  const done = answers.length
  const finished = !card && remaining === 0 && done > 0
  const confirmedActivity = activity?.started ? activity : undefined
  const confirmedToday = confirmedActivity?.days.find(
    (day) => day.date === confirmedActivity.localDate
  )
  const dayAcknowledged =
    done === 1 && !activityPending && !!confirmedToday?.answers
  const showProgress = card !== undefined || remaining > 0 || finished
  const schedule = finished ? finishSchedule : data
  const nextReview = !practice && complete && schedule?.nextDueAt && (
    <NextReview dueAt={schedule.nextDueAt} now={schedule.now} />
  )
  const checking = busy && (
    <output className='study-notice'>Проверяем очередь…</output>
  )

  return (
    <>
      <div className='study-header'>
        <div className='study-session-title'>
          {(card || finished) && (
            <button
              type='button'
              className='study-quiet study-back'
              aria-label='Колоды'
              title='К колодам'
              disabled={busy && !finished}
              onClick={onBack}
            >
              <Icon name='left' />
            </button>
          )}
          <h2 ref={heading} tabIndex={-1} dir='auto'>
            {mode !== 'plan' ? (
              <>
                {practice ? 'Тренировка' : 'Повторение'}
                {(deck || card) && (
                  <>
                    {' '}
                    · <bdi>{deck || card?.deck}</bdi>
                  </>
                )}
              </>
            ) : deck === today ? (
              card ? (
                <>
                  Сегодня · <bdi>{card.deck}</bdi>
                </>
              ) : (
                'Сегодня'
              )
            ) : (
              deck
            )}
          </h2>
          {card && !practice && (
            <FlashcardDeleteButton
              disabled={deleteDisabled}
              onClick={onDelete}
            />
          )}
        </div>
        {showProgress && (
          <div className='study-progress'>
            <progress
              value={done}
              max={Math.max(1, done + remaining)}
              aria-label='Прогресс занятия'
            />
            {!finished &&
              (dayAcknowledged ? (
                <output className='study-cheer'>Сегодня засчитано</output>
              ) : (
                <FlashcardCheer answers={answers} />
              ))}
            {!finished && (
              <span className='study-remaining'>Осталось · {remaining}</span>
            )}
          </div>
        )}
      </div>

      {card ? (
        <>
          <div className='study-viewport'>
            <StudyCard
              key={`${card.id}:${card.revision}`}
              card={card}
              controls={controls}
              revealed={revealed}
              hintShown={hintShown}
              disabled={ratingDisabled}
              onRate={onRate}
              onToggleHint={onToggleHint}
              onFlip={
                busy
                  ? undefined
                  : () => {
                      revealButton.current?.focus({ preventScroll: true })
                      onFlip()
                    }
              }
            />
          </div>
          <div
            ref={controls}
            className='study-controls'
            data-pending-rating={pending?.rating}
          >
            <fieldset
              className='study-ratings'
              aria-label='Действия с карточкой'
              onPointerDown={onRatingPointerDown}
              onClickCapture={onRatingClickCapture}
            >
              <button
                type='button'
                data-rating='again'
                disabled={ratingDisabled}
                onClick={() => onRate('again')}
                aria-keyshortcuts='ArrowLeft'
              >
                <kbd aria-hidden='true'>←</kbd>
                <span>
                  Не помню
                  {!practice && (
                    <small>{intervalLabel(card.againSeconds)}</small>
                  )}
                </span>
              </button>
              <button
                ref={revealButton}
                type='button'
                className={
                  revealed ? 'study-reveal' : 'study-primary study-reveal'
                }
                disabled={busy}
                onClick={onFlip}
                aria-expanded={revealed}
                aria-keyshortcuts='Space'
              >
                <span>{revealed ? 'Скрыть ответ' : 'Показать ответ'}</span>
                <kbd aria-hidden='true'>Пробел</kbd>
              </button>
              <button
                type='button'
                data-rating='remember'
                disabled={ratingDisabled}
                onClick={() => onRate('remember')}
                aria-keyshortcuts='ArrowRight'
              >
                <span>
                  Помню
                  {!practice && (
                    <small>{intervalLabel(card.rememberSeconds)}</small>
                  )}
                </span>
                <kbd aria-hidden='true'>→</kbd>
              </button>
            </fieldset>
            {undoButton}
            {done === 0 && !pending && !full && (
              <p className='study-swipe footnote'>Свайпните в сторону оценки</p>
            )}
          </div>
          <div className='study-status'>
            {saving}
            {busy && (
              <output className='study-notice'>
                {pending
                  ? 'Сохраняем оценку на сервере…'
                  : 'Загружаем карточки…'}
              </output>
            )}
          </div>
          {retrySend && <div className='study-sync'>{retrySend}</div>}
        </>
      ) : finished ? (
        <FlashcardFinish
          key={studyRoundId}
          answers={answers}
          celebrated={celebrated}
          studyRoundId={studyRoundId}
          roundId={roundId}
          shownRewards={shownRewards}
          activity={confirmedActivity}
          activityError={activityStatus === 'error'}
          activityPending={!!activityPending}
          activityStarted={data.activity?.started === true}
          skipped={skipped}
          mode={mode}
          practiceCount={Math.min(practiceBatch, data.total - data.newCount)}
          onPractice={onPractice}
          complete={complete}
          status={
            <>
              {checking}
              {saving}
            </>
          }
          scheduleDetails={
            <>
              {practice && <p>Расписание не изменилось</p>}
              {complete && finishSchedule && !skipped && (
                <p>
                  {finishSchedule.hasDue
                    ? 'Есть карточки для следующего занятия'
                    : 'Сейчас всё повторено'}
                </p>
              )}
              {nextReview}
            </>
          }
          undoButton={undoButton}
          backButton={finishButton}
          onBack={onBack}
          onContinueNew={onContinueNew}
          canContinue={complete && !!finishSchedule?.hasDue && !practice}
          onContinue={onContinue}
        />
      ) : (
        <div className='study-empty'>
          <div className='study-deck-icon'>
            <Icon name={complete ? 'check' : 'stack'} />
          </div>
          <h3 ref={completion} tabIndex={-1}>
            {complete
              ? practice
                ? 'Пока нет изученных карточек'
                : data.total
                  ? 'Сейчас всё повторено'
                  : 'Карточек в колоде больше нет'
              : remaining
                ? 'Продолжаем занятие'
                : 'Очередь повторения'}
          </h3>
          {nextReview}
          {checking}
          {undoButton}
          <div className='study-empty-actions'>
            {complete && !practice && data.total > data.newCount && (
              <button type='button' onClick={onPractice}>
                Свободная тренировка
              </button>
            )}
            <button
              type='button'
              className='study-primary'
              disabled={busy}
              onClick={onBack}
            >
              <Icon name='left' />К колодам
            </button>
          </div>
          {saving}
        </div>
      )}
    </>
  )
}
