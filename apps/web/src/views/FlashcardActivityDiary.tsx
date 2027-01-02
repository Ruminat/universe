import { useId, useState } from 'react'
import type { FlashcardActivity } from '../lib/flashcard-activity-api'
import {
  achievementLabel,
  awardsByDate,
  type FlashcardAchievement
} from '../lib/flashcard-achievements'
import { monthOf, shiftMonth } from '../lib/flashcard-calendar'
import {
  answerCount,
  dayCount,
  distinctCards
} from '../lib/flashcard-quantities'
import { fmtDate } from '../lib/format'
import { AwardIcon } from './FlashcardAwardIcon'
import { FlashcardMonth } from './FlashcardMonth'
import {
  useFlashcardMonthDays,
  type ReadFlashcardMonth
} from './FlashcardMonthDays'
import { FlashcardStreak } from './FlashcardStreak'
import './flashcard-activity-diary.css'

type Status = 'loading' | 'ready' | 'error'

const achievementGroups = [
  { kind: 'firstFinish', label: 'Первое занятие' },
  { kind: 'streak', label: 'Дни подряд' },
  { kind: 'volume', label: 'За день' },
  { kind: 'total', label: 'За всё время' },
  { kind: 'record', label: 'Личный рекорд' }
]

function Achievements({
  achievements
}: {
  achievements: FlashcardAchievement[]
}) {
  const groups = achievementGroups.flatMap((group) => {
    const items = achievements.flatMap((achievement) => {
      const label =
        achievement.kind === group.kind && achievementLabel(achievement)
      return label ? [{ ...achievement, label }] : []
    })
    return items.length ? [{ ...group, items }] : []
  })
  return (
    <section className='flashcard-diary-group' aria-label='Достижения'>
      <h3>Достижения</h3>
      {groups.length ? (
        groups.map(({ kind, label, items }) => (
          <div key={kind} className='flashcard-diary-group'>
            {items.length > 1 && <h4>{label}</h4>}
            <ul className='flashcard-diary-list'>
              {items.map(({ id, date, label }) => (
                <li key={id}>
                  <span>{label}</span>
                  <time className='meta' dateTime={date}>
                    {fmtDate(date)}
                  </time>
                </li>
              ))}
            </ul>
          </div>
        ))
      ) : (
        <p className='footnote'>Достижений пока нет.</p>
      )}
    </section>
  )
}

function History({ activity }: { activity: FlashcardActivity }) {
  return (
    <>
      <dl className='flashcard-diary-facts'>
        <div>
          <dt>Лучшая серия</dt>
          <dd>{dayCount(activity.bestStreak)}</dd>
        </div>
        {activity.bestDay && (
          <div>
            <dt>Лучший день</dt>
            <dd>
              {distinctCards(activity.bestDay.unique)} ·{' '}
              {fmtDate(activity.bestDay.date)}
            </dd>
          </div>
        )}
        <div>
          <dt>За всё время</dt>
          <dd>{distinctCards(activity.lifetimeUnique)}</dd>
        </div>
      </dl>
      <Achievements achievements={activity.achievements} />
      <section className='flashcard-diary-group' aria-label='Последние 28 дней'>
        <h3>Последние 28 дней</h3>
        <ol className='flashcard-diary-list'>
          {activity.days.toReversed().map((day) => (
            <li key={day.date}>
              <time dateTime={day.date}>{fmtDate(day.date)}</time>
              <span className='meta'>
                {day.tracked
                  ? `${distinctCards(day.unique)} · ${answerCount(day.answers)}`
                  : 'Нет истории'}
                {day.practice > 0 && ` · Тренировка · ${day.practice}`}
                {day.datedBySync > 0 &&
                  ` · По дате синхронизации · ${day.datedBySync}`}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </>
  )
}

const monthName = new Intl.DateTimeFormat('ru-RU', {
  month: 'long',
  timeZone: 'UTC'
})

function monthTitle(month: string, currentMonth: string) {
  const name = monthName.format(new Date(month + '-01T00:00:00Z'))
  const year = month.slice(0, 4)
  return year === currentMonth.slice(0, 4) ? name : `${name} ${year}`
}

function Goal({
  label,
  value,
  target
}: {
  label: string
  value: number
  target: number
}) {
  const width = `${Math.min(100, (value / target) * 100)}%`
  return (
    <div className='flashcard-diary-goal'>
      <span className='sr-only'>
        До награды «{label}»: {value} из {target}
      </span>
      <span className='flashcard-diary-goal-track' aria-hidden='true'>
        <span style={{ width }} />
      </span>
      <span className='flashcard-diary-goal-target' aria-hidden='true'>
        <AwardIcon />
        {target}
      </span>
    </div>
  )
}

function StartedDiary({
  activity,
  pending,
  plannedRemaining,
  pendingAnswerTimes,
  readMonth
}: {
  activity: FlashcardActivity
  pending: number
  plannedRemaining: boolean
  pendingAnswerTimes: readonly string[] | undefined
  readMonth: ReadFlashcardMonth
}) {
  const [chosenMonth, setChosenMonth] = useState<string>()
  const currentMonth = monthOf(activity.localDate)
  const month = chosenMonth ?? currentMonth
  const { days, failed, retry } = useFlashcardMonthDays(
    activity,
    month,
    readMonth
  )
  const localDate = new Intl.DateTimeFormat('sv-SE', {
    timeZone: activity.timeZone,
    dateStyle: 'short'
  })
  const firstMonth = monthOf(
    localDate.format(Date.parse(activity.trackingSince))
  )
  const pendingDates = new Set(
    pendingAnswerTimes?.flatMap((timestamp) => {
      const time = Date.parse(timestamp)
      return Number.isFinite(time) ? [localDate.format(time)] : []
    })
  )
  const today = activity.days.find(({ date }) => date === activity.localDate)
  const answeredToday = (today?.answers ?? 0) > 0
  const awards = awardsByDate(activity.achievements)
  const { streak: nextStreak, volume: nextVolume } = activity.next

  function turn(offset: number) {
    const next = shiftMonth(month, offset)
    if (next < firstMonth || next > currentMonth) return
    setChosenMonth(next === currentMonth ? undefined : next)
  }

  return (
    <div className='flashcard-diary-body'>
      <FlashcardStreak
        streak={activity.currentStreak}
        answeredToday={answeredToday}
        pending={pending > 0}
        awards={(answeredToday && awards.get(activity.localDate)) || []}
      >
        {nextStreak && nextStreak > 1 ? (
          <Goal
            label={`${dayCount(nextStreak)} подряд`}
            value={activity.currentStreak}
            target={nextStreak}
          />
        ) : (
          plannedRemaining &&
          nextVolume && (
            <Goal
              label={`${nextVolume} за сегодня`}
              value={today?.unique ?? 0}
              target={nextVolume}
            />
          )
        )}
      </FlashcardStreak>
      {failed && (
        <div className='flashcard-diary-failed'>
          <output className='meta'>Не удалось загрузить месяц целиком.</output>
          <button type='button' onClick={retry}>
            Повторить
          </button>
        </div>
      )}
      <FlashcardMonth
        month={month}
        navigation={
          <div className='flashcard-diary-months'>
            <button
              type='button'
              aria-label='Предыдущий месяц'
              aria-disabled={month <= firstMonth}
              onClick={() => turn(-1)}
            >
              ‹
            </button>
            <span aria-live='polite'>{monthTitle(month, currentMonth)}</span>
            <button
              type='button'
              aria-label='Следующий месяц'
              aria-disabled={month >= currentMonth}
              onClick={() => turn(1)}
            >
              ›
            </button>
          </div>
        }
        days={days}
        today={activity.localDate}
        pendingDates={pendingDates}
        awards={awards}
      />
      <details>
        <summary>
          <AwardIcon />
          История
        </summary>
        <div className='flashcard-diary-detail'>
          <History activity={activity} />
        </div>
      </details>
    </div>
  )
}

export function FlashcardActivityDiary({
  activity,
  status,
  pending,
  plannedRemaining,
  pendingAnswerTimes,
  readMonth
}: {
  activity: FlashcardActivity | { started: false } | undefined
  status: Status
  pending: number
  plannedRemaining: boolean
  pendingAnswerTimes?: readonly string[] | undefined
  readMonth: ReadFlashcardMonth
}) {
  const heading = useId()
  if (!activity && status === 'ready') return null
  return (
    <section className='flashcard-diary' aria-labelledby={heading}>
      <h2 id={heading} className='sr-only'>
        Дневник занятий
      </h2>
      {status === 'error' ? (
        <output className='footnote'>Статистика временно недоступна.</output>
      ) : activity?.started ? (
        <StartedDiary
          activity={activity}
          pending={pending}
          plannedRemaining={plannedRemaining}
          pendingAnswerTimes={pendingAnswerTimes}
          readMonth={readMonth}
        />
      ) : activity ? (
        <FlashcardStreak
          streak={0}
          answeredToday={false}
          pending={pending > 0}
          awards={[]}
        />
      ) : (
        <output className='footnote'>Загружаем дневник…</output>
      )}
    </section>
  )
}
