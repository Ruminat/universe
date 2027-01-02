import { useEffect, useRef, useState } from 'react'
import { dayCount } from '../lib/flashcard-quantities'
import type { Answer } from '../views/FlashcardAnswers'
import { FlashcardActivityDiary } from '../views/FlashcardActivityDiary'
import { FlashcardFinish } from '../views/FlashcardFinish'
import '../views/Flashcards.css'
import {
  standActivity,
  standMonth,
  type StandHistory
} from './rewards-activity'
import './flashcards-rewards.css'

const scenarios = {
  first: { label: 'День 1', day: 1, streak: 1, best: 1, size: 3 },
  second: { label: 'День 2', day: 2, streak: 2, best: 2, size: 3 },
  week: { label: 'Неделя', day: 7, streak: 7, best: 7, size: 12 },
  return: { label: 'После пропуска', day: 9, streak: 1, best: 7, size: 3 },
  months: { label: 'Месяцы', day: 24, streak: 16, best: 30, size: 3 },
  offline: { label: 'Офлайн', day: 7, streak: 7, best: 7, size: 3 }
} as const

type Scenario = keyof typeof scenarios
const options = Object.keys(scenarios) as Scenario[]
const cards = [
  'finestra',
  'ponte',
  'sentiero',
  'bosco',
  'isola',
  'nuvola',
  'sorgente',
  'giardino',
  'nebbia',
  'prato'
]
export function FlashcardsRewardsStand() {
  const [scenario, setScenario] = useState<Scenario>('first')
  const [screen, setScreen] = useState<'decks' | 'study' | 'finish'>('decks')
  const [answers, setAnswers] = useState<boolean[]>([])
  const [previousRound, setPreviousRound] = useState<boolean[]>([])
  const [synced, setSynced] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const finishButton = useRef<HTMLButtonElement>(null)
  const celebrated = useRef<string | undefined>(undefined)
  const shownRewards = useRef(new Set<string>())
  const focusOnTransition = useRef(false)
  useEffect(() => {
    if (focusOnTransition.current) {
      const target = screen === 'finish' ? finishButton : heading
      target.current?.focus()
    }
    focusOnTransition.current = false
  }, [screen])
  const data = scenarios[scenario]
  const allAnswers = [...previousRound, ...answers]
  const answered = allAnswers.length > 0
  const pending = scenario === 'offline' && answered && !synced
  const ratings: Answer[] = answers.map((remembered, id) => ({
    id,
    rating: remembered ? 'remember' : 'again'
  }))
  const unique = Math.min(
    cards.length,
    Math.max(previousRound.length, answers.length, 0),
    data.size
  )
  const today = `2026-06-${String(data.day).padStart(2, '0')}`
  const history: StandHistory = {
    today,
    since: scenario === 'months' ? '2026-03-18' : '2026-06-01',
    missed: ['2026-04-09', '2026-05-15', '2026-05-16', '2026-06-08'],
    answers: pending ? 0 : allAnswers.length,
    unique: pending ? 0 : unique
  }
  const dayStatus = pending
    ? 'День уточнится после синхронизации.'
    : answered
      ? `Сегодня засчитано · ${dayCount(data.streak)} подряд`
      : data.streak === 1
        ? 'Один ответ — и день засчитан.'
        : `${dayCount(data.streak - 1)} подряд · сегодня ещё нет`
  const activity = standActivity(history)
  const roundId = `${scenario}:${previousRound.length}`
  if (screen === 'finish' && !pending) {
    const before = standActivity({
      ...history,
      answers: previousRound.length,
      unique: Math.min(unique, previousRound.length)
    })
    const previousIds = new Set(before.achievements.map(({ id }) => id))
    activity.round = {
      id: roundId,
      accepted: answers.length,
      complete: true,
      datedBySync: 0,
      achievements: activity.achievements.filter(
        ({ id }) => !previousIds.has(id)
      )
    }
  }

  function reset(value: Scenario) {
    shownRewards.current.clear()
    celebrated.current = undefined
    setScenario(value)
    setScreen('decks')
    setAnswers([])
    setPreviousRound([])
    setSynced(false)
  }

  function start() {
    setPreviousRound(allAnswers)
    setAnswers([])
    show('study')
  }

  function show(next: typeof screen) {
    focusOnTransition.current = true
    setScreen(next)
  }

  function submit(remembered: boolean) {
    const next = [...answers, remembered]
    setAnswers(next)
    if (next.length === data.size) show('finish')
  }

  return (
    <div className='rewards-stand'>
      <nav className='rewards-scenarios' aria-label='Сценарии прототипа'>
        {options.map((option) => (
          <button
            className='chip'
            type='button'
            key={option}
            aria-pressed={scenario === option}
            onClick={() => reset(option)}
          >
            {scenarios[option].label}
          </button>
        ))}
      </nav>
      {screen === 'decks' && (
        <>
          <header className='rewards-header'>
            <h1 ref={heading} tabIndex={-1}>
              Flashcards
            </h1>
            <button className='rewards-primary' type='button' onClick={start}>
              Заниматься
            </button>
          </header>
          <FlashcardActivityDiary
            key={scenario}
            activity={activity}
            status='ready'
            pending={pending ? 1 : 0}
            pendingAnswerTimes={pending ? [today + 'T12:00:00Z'] : []}
            plannedRemaining
            readMonth={(month) => Promise.resolve(standMonth(month, history))}
          />
          <section className='rewards-panel' aria-label='Колоды'>
            <h2>Итальянский</h2>
            <p className='meta'>{data.size} к повторению</p>
          </section>
        </>
      )}
      {screen === 'study' && (
        <section
          className='rewards-panel rewards-study'
          aria-labelledby='study-title'
        >
          <h1 id='study-title' ref={heading} tabIndex={-1}>
            Итальянский
          </h1>
          <p className='meta'>
            {answers.length + 1} из {data.size}
          </p>
          <p className='rewards-feedback' aria-live='polite'>
            {answered ? dayStatus : ''}
          </p>
          <p className='rewards-word' lang='it'>
            {cards[answers.length % cards.length]}
          </p>
          <div className='rewards-actions'>
            <button type='button' onClick={() => submit(false)}>
              Не помню
            </button>
            <button
              className='rewards-primary'
              type='button'
              onClick={() => submit(true)}
            >
              Помню
            </button>
          </div>
        </section>
      )}
      {screen === 'finish' && (
        <div className='flashcards'>
          <FlashcardFinish
            answers={ratings}
            celebrated={celebrated}
            studyRoundId={roundId}
            roundId={roundId}
            shownRewards={shownRewards}
            activity={activity}
            activityError={false}
            activityPending={pending}
            activityStarted
            skipped={0}
            mode='plan'
            practiceCount={0}
            onPractice={start}
            complete
            status={null}
            scheduleDetails={<p>Следующее повторение завтра</p>}
            undoButton={
              <button
                type='button'
                className='study-quiet study-undo'
                onClick={() => {
                  setAnswers(answers.slice(0, -1))
                  show('study')
                }}
              >
                Отменить оценку
              </button>
            }
            backButton={finishButton}
            onBack={() => show('decks')}
            onContinueNew={start}
            canContinue={false}
            onContinue={start}
          />
          {pending && (
            <button type='button' onClick={() => setSynced(true)}>
              Имитировать синхронизацию
            </button>
          )}
        </div>
      )}
    </div>
  )
}
