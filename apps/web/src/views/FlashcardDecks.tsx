import { formatFlashcardCount } from '../lib/flashcard-import'
import type { StudyMode } from '../lib/flashcard-storage'
import { FlashcardModes } from './FlashcardModes'
import type { ReactNode, RefObject } from 'react'
import {
  dateLabel,
  newBatch,
  practiceBatch,
  today,
  type FlashcardStudy
} from './FlashcardStudy'
import { Icon } from './FlashcardStudyCard'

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

function studyLaunch(
  mode: StudyMode,
  { due, newCount, total }: Pick<FlashcardStudy, 'due' | 'newCount' | 'total'>
) {
  const reviews = due - newCount
  if (mode === 'plan' && due) {
    return {
      mode: 'plan' as const,
      title: 'Сегодня',
      detail: `Повторить ${reviews} · Новых ${Math.min(newBatch, newCount)}${newCount > newBatch ? ` из ${newCount}` : ''}`,
      action: 'Заниматься',
      deckAction: 'Начать занятие',
      deckDetail: [
        reviews && `Повторить ${reviews}`,
        newCount && `Новых ${newCount}`
      ]
        .filter(Boolean)
        .join(' · ')
    }
  }
  if (mode === 'review' && reviews) {
    return {
      mode: 'review' as const,
      title: 'Только повторение',
      detail: `Повторить ${reviews} · Без новых`,
      action: 'Повторить',
      deckAction: 'Повторить',
      deckDetail: `Повторить ${reviews}`
    }
  }
  const count = Math.min(practiceBatch, total - newCount)
  const complete = mode !== 'practice'
  return {
    mode: 'practice' as const,
    title: !count
      ? 'Пока только новые'
      : complete
        ? 'На сегодня всё'
        : 'Свободная тренировка',
    detail: count
      ? `${formatFlashcardCount(count)} · Без изменения расписания`
      : 'Выберите «По плану», чтобы начать',
    action: 'Тренироваться',
    deckAction: count ? 'Открыть тренировку' : 'Пока только новые',
    deckDetail: !count
      ? 'Пока только новые'
      : mode === 'plan'
        ? 'Всё повторено · Тренировка'
        : `Тренировка · ${count}`,
    unavailable: !count,
    showNext: complete
  }
}

export function FlashcardDecks({
  mode,
  onModeChange,
  data,
  busy,
  loadingDeck,
  syncPending,
  activityDiary,
  decksHeading,
  onSelect,
  onCatalog,
  onImport
}: {
  mode: StudyMode
  onModeChange: (mode: StudyMode) => void
  data: FlashcardStudy
  busy: boolean
  loadingDeck: { deck: string | undefined } | undefined
  syncPending: number
  activityDiary?: ReactNode
  decksHeading: RefObject<HTMLHeadingElement | null>
  onSelect: (selected: string, mode: StudyMode) => void
  onCatalog: (deck: string, href: string) => void
  onImport: () => void
}) {
  const launch = studyLaunch(mode, data)
  const blocked = busy || !!syncPending
  return (
    <>
      {!!data.decks.length && (
        <div className='study-today'>
          <div className='study-deck-content'>
            <h2>{launch.title}</h2>
            <p>{launch.detail}</p>
            {launch.showNext && data.nextDueAt && (
              <NextReview dueAt={data.nextDueAt} now={data.now} />
            )}
          </div>
          <div className='study-launch'>
            <button
              type='button'
              className='study-primary'
              data-deck={today}
              disabled={blocked || launch.unavailable}
              onClick={() => onSelect(today, launch.mode)}
            >
              {busy && loadingDeck?.deck === today
                ? 'Открываем…'
                : launch.action}
            </button>
            <FlashcardModes
              mode={mode}
              disabled={busy}
              onChange={onModeChange}
            />
          </div>
        </div>
      )}
      {activityDiary}
      <div className='study-header'>
        <div className='study-header-row'>
          <h2 ref={decksHeading} tabIndex={-1}>
            Колоды
          </h2>
          <button
            type='button'
            className='study-quiet study-import-button'
            disabled={blocked}
            onClick={onImport}
          >
            Импорт из ИИ
          </button>
        </div>
        <output className='study-notice'>
          {busy &&
            loadingDeck &&
            loadingDeck.deck === undefined &&
            'Обновляем список колод…'}
        </output>
      </div>
      {data.decks.length ? (
        <ul className='study-decks'>
          {data.decks.map((item) => {
            const opening = busy && loadingDeck?.deck === item.deck
            const start = studyLaunch(mode, item)
            const label = opening ? 'Открываем…' : start.deckAction
            return (
              <li key={item.deck} data-available={!start.unavailable}>
                <div className='study-deck-content'>
                  <h3 dir='auto'>{item.deck}</h3>
                  <p>
                    Изучено {item.total - item.newCount} из {item.total}
                  </p>
                  <p>{opening ? 'Открываем…' : start.deckDetail}</p>
                  {!item.due && item.nextDueAt && (
                    <p>
                      Повтор{' '}
                      <time dateTime={item.nextDueAt}>
                        {dateLabel.format(new Date(item.nextDueAt))}
                      </time>
                    </p>
                  )}
                </div>
                <a
                  className='study-deck-catalog'
                  data-catalog-deck={item.deck}
                  href={`?${new URLSearchParams({ deck: item.deck })}`}
                  aria-label={`Все карточки «${item.deck}»`}
                  onClick={(event) => {
                    if (
                      event.button !== 0 ||
                      event.metaKey ||
                      event.ctrlKey ||
                      event.shiftKey ||
                      event.altKey
                    )
                      return
                    event.preventDefault()
                    onCatalog(item.deck, event.currentTarget.href)
                  }}
                >
                  Все карточки
                </a>
                <button
                  type='button'
                  className='study-deck-action'
                  data-deck={item.deck}
                  disabled={blocked || start.unavailable}
                  aria-label={`${label} «${item.deck}»`}
                  onClick={() => onSelect(item.deck, start.mode)}
                >
                  <Icon name='chevron' />
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <div className='study-empty'>
          <div className='study-deck-icon'>
            <Icon name='stack' />
          </div>
          <h3>Карточек пока нет</h3>
        </div>
      )}
    </>
  )
}
