import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject
} from 'react'
import type { FlashcardActivity } from '../lib/flashcard-activity-api'
import { formatFlashcardCount } from '../lib/flashcard-import'
import {
  chooseReward,
  flashcardRewardKey,
  type FlashcardReward
} from '../lib/flashcard-reward-choice'
import type { StudyMode } from '../lib/flashcard-storage'
import { sessionResult, type Answer } from './FlashcardAnswers'
import { AwardIcon } from './FlashcardAwardIcon'
import { launchConfetti } from './FlashcardConfetti'
import { newBatch } from './FlashcardStudy'
import { Icon } from './FlashcardStudyCard'

function FinishRing({
  percent,
  total,
  highlight,
  perfect,
  studyRoundId,
  celebrated
}: {
  percent: number
  total: number
  highlight: boolean
  perfect: boolean
  studyRoundId: string | undefined
  celebrated: RefObject<string | undefined>
}) {
  const ring = useRef<SVGSVGElement>(null)

  useEffect(() => {
    if (!studyRoundId || celebrated.current === studyRoundId) return
    let stop: (() => void) | undefined
    const frame = requestAnimationFrame(() => {
      const origin = ring.current
      if (!origin) return
      celebrated.current = studyRoundId
      stop = launchConfetti(
        origin,
        (highlight ? 48 : 22) + Math.min(24, total),
        highlight ? 0.85 : 0.5
      )
    })
    return () => {
      cancelAnimationFrame(frame)
      stop?.()
    }
  }, [celebrated, highlight, studyRoundId, total])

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
      {perfect && (
        <>
          <g transform='translate(10 21)'>
            <path
              className='study-finish-heart'
              d='M9 15C7 13 1 9 1 5.5 1 1 6-.5 9 3c3-3.5 8-2 8 2.5C17 9 11 13 9 15Z'
            />
          </g>
          <g transform='translate(74 29) scale(.85)'>
            <path
              className='study-finish-heart study-finish-heart-late'
              d='M9 15C7 13 1 9 1 5.5 1 1 6-.5 9 3c3-3.5 8-2 8 2.5C17 9 11 13 9 15Z'
            />
          </g>
        </>
      )}
    </svg>
  )
}

const plural = new Intl.PluralRules('ru-RU')

function tomorrowLabel(count: number, canContinueStreak: boolean) {
  if (!count)
    return canContinueStreak
      ? 'Завтра хватит одного ответа, чтобы продлить серию'
      : 'В следующий раз начните с одного ответа'
  const verb = plural.select(count) === 'one' ? 'вернётся' : 'вернутся'
  return `Завтра ${verb} ${formatFlashcardCount(count)}`
}

function streakLabel(length: number) {
  const category = plural.select(length)
  const days = category === 'one' ? 'день' : category === 'few' ? 'дня' : 'дней'
  return `${length} ${days} подряд`
}

function rewardText({ kind, threshold }: FlashcardReward) {
  switch (kind) {
    case 'firstFinish':
      return 'Первое занятие в дневнике'
    case 'streak':
      if (threshold === 7) return 'Семь дней подряд'
      return streakLabel(threshold ?? 1)
    case 'volume':
      return `${formatFlashcardCount(threshold ?? 0)} за день`
    case 'total':
      return `${formatFlashcardCount(threshold ?? 0)} за всё время`
    case 'record':
      return 'Личный рекорд'
  }
}

function roundRewards(round: NonNullable<FlashcardActivity['round']>) {
  return round.achievements.flatMap(({ kind, ...fact }) => {
    switch (kind) {
      case 'firstFinish':
      case 'streak':
      case 'volume':
      case 'total':
      case 'record':
        return [{ ...fact, kind, roundId: round.id }]
      default:
        return []
    }
  })
}

// The result and return button are available before server confirmation.
export function FlashcardFinish({
  answers,
  celebrated,
  studyRoundId,
  roundId,
  shownRewards,
  activity,
  activityError,
  activityPending,
  activityStarted,
  skipped,
  mode,
  practiceCount,
  onPractice,
  complete,
  status,
  scheduleDetails,
  undoButton,
  backButton,
  onBack,
  onContinueNew,
  canContinue,
  onContinue
}: {
  answers: Answer[]
  celebrated: RefObject<string | undefined>
  studyRoundId: string | undefined
  roundId: string | undefined
  shownRewards: RefObject<Set<string>>
  activity: FlashcardActivity | undefined
  activityError: boolean
  activityPending: boolean
  activityStarted: boolean
  skipped: number
  mode: StudyMode
  practiceCount: number
  onPractice: () => void
  complete: boolean
  status: ReactNode
  scheduleDetails: ReactNode
  undoButton: ReactNode
  backButton: RefObject<HTMLButtonElement | null>
  onBack: () => void
  onContinueNew: () => void
  canContinue: boolean
  onContinue: () => void
}) {
  const title = useId()
  const { remembered, percent, best, recovered, praise, highlight, perfect } =
    sessionResult(answers)
  const round = activity?.round?.id === roundId ? activity?.round : undefined
  // Keep the visible choice stable while recording it for later finishes.
  const [previousRewards] = useState(() => new Set(shownRewards.current))
  const rewards =
    round && !activityPending
      ? chooseReward(roundRewards(round), round.id, previousRewards)
      : undefined
  const mainReward = rewards?.main
  const secondaryRewards = rewards?.secondary
  useEffect(() => {
    if (!mainReward) return
    const remember = () => {
      if (document.hidden) return
      shownRewards.current.add(flashcardRewardKey(mainReward))
      for (const reward of secondaryRewards ?? [])
        shownRewards.current.add(flashcardRewardKey(reward))
    }
    remember()
    document.addEventListener('visibilitychange', remember)
    return () => document.removeEventListener('visibilitychange', remember)
  }, [mainReward, secondaryRewards, shownRewards])
  const today = activity?.days.find(({ date }) => date === activity.localDate)
  const countedToday = !!today?.answers
  const nextStreak = activity?.next.streak
  const nearStreakMilestone =
    activity &&
    countedToday &&
    nextStreak != null &&
    nextStreak >= 7 &&
    nextStreak === activity.currentStreak + 1
  return (
    <div className='study-empty study-finish'>
      <div className='study-finish-result' data-highlight={highlight}>
        <FinishRing
          percent={percent}
          total={answers.length}
          highlight={highlight}
          perfect={perfect}
          studyRoundId={studyRoundId}
          celebrated={celebrated}
        />
        <div className='study-finish-result-copy'>
          <h3 id={title}>Занятие завершено</h3>
          <p id={`${title}-praise`} className='study-finish-praise'>
            {praise}
          </p>
          <p id={`${title}-score`}>
            Помню ·{' '}
            <strong>
              {remembered} из {answers.length}
            </strong>
          </p>
        </div>
      </div>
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
          aria-describedby={`${title} ${title}-praise ${title}-score`}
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
      {activityStarted && (
        <div className='study-finish-activity' aria-live='polite'>
          {activityPending ? (
            <p>Ответы на устройстве · уточним после синхронизации</p>
          ) : activityError ? (
            <p>Статистика временно недоступна</p>
          ) : (
            activity && (
              <>
                {mainReward && (
                  <ul
                    className='study-finish-awards'
                    aria-label='Новые достижения'
                  >
                    {[mainReward, ...(secondaryRewards ?? [])].map((reward) => (
                      <li key={flashcardRewardKey(reward)}>
                        <AwardIcon />
                        {rewardText(reward)}
                      </li>
                    ))}
                  </ul>
                )}
                <div className='study-finish-next'>
                  {countedToday && (
                    <p className='study-finish-day'>
                      Сегодня засчитано · {streakLabel(activity.currentStreak)}
                    </p>
                  )}
                  {nearStreakMilestone && (
                    <p className='study-finish-goal'>
                      {nextStreak === 7
                        ? 'Ещё день — и целая неделя подряд!'
                        : `Ещё день — и ${streakLabel(nextStreak)}!`}
                    </p>
                  )}
                  <p>
                    {tomorrowLabel(
                      activity.dueTomorrow,
                      countedToday && activity.currentStreak > 0
                    )}
                  </p>
                </div>
              </>
            )
          )}
        </div>
      )}
      <details className='study-finish-details'>
        <summary>
          <Icon name='chevron' /> Подробности занятия
        </summary>
        <dl className='study-finish-stats'>
          <div>
            <dt>Ответов за занятие</dt>
            <dd>{answers.length}</dd>
          </div>
          <div>
            <dt>Помню</dt>
            <dd>{percent}%</dd>
          </div>
          <div>
            <dt>Помню подряд</dt>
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
        {scheduleDetails}
        {!activityPending && !!round?.datedBySync && (
          <p>Учтено по дате синхронизации</p>
        )}
      </details>
    </div>
  )
}
