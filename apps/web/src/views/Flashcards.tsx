import { useEffect, useRef } from 'react'
import { readFlashcardActivityMonth } from '../lib/flashcard-activity-api'
import { SESSION_ENDED } from '../lib/private-api'
import { FlashcardCatalog } from './FlashcardCatalog'
import { FlashcardDecks } from './FlashcardDecks'
import { FlashcardDeleteDialog } from './FlashcardDelete'
import { FlashcardImportDialog } from './FlashcardImportDialog'
import { FlashcardSession } from './FlashcardSession'
import { importFlashcards, type FlashcardStudy } from './FlashcardStudy'
import { Icon } from './FlashcardStudyCard'
import { useFlashcardStudySession } from './FlashcardStudySession'
import { undoShortcut } from './FlashcardStudyKeys'
import { useFlashcardActivity } from './FlashcardActivitySession'
import { FlashcardActivityDiary } from './FlashcardActivityDiary'
import './Flashcards.css'

export type { FlashcardStudy }
export { readFlashcardStudy } from './FlashcardStudy'

export default function Flashcards({ initial }: { initial: FlashcardStudy }) {
  const shownRewards = useRef(new Set<string>())
  useEffect(() => {
    const clear = () => shownRewards.current.clear()
    document.addEventListener(SESSION_ENDED, clear)
    return () => document.removeEventListener(SESSION_ENDED, clear)
  }, [])

  const {
    preference,
    chooseMode,
    mode,
    reviews,
    sync,
    full,
    deck,
    catalogDeck,
    setCatalogDeck,
    decksHeading,
    heading,
    completion,
    finishButton,
    section,
    revealButton,
    data,
    last,
    answers,
    studyRoundId,
    roundId,
    revealed,
    hintShown,
    toggleHint,
    deleting,
    setDeleting,
    importing,
    setImporting,
    imported,
    action,
    error,
    busy,
    pending,
    skipped,
    remaining,
    card,
    ratingDisabled,
    deleteDisabled,
    complete,
    finishSchedule,
    flip,
    confirmDelete,
    deleted,
    select,
    undo,
    rate,
    retry,
    updateCatalog,
    pressCard,
    captureRatingClick,
    continueNew,
    trackDelete
  } = useFlashcardStudySession(initial)

  const diaryAvailable = data.activity !== undefined
  const finishedRound =
    deck !== undefined && !card && remaining === 0 && answers.length > 0
  const diary = useFlashcardActivity(
    diaryAvailable,
    finishedRound ? roundId : undefined,
    sync,
    deck === undefined ? 'decks' : finishedRound ? 'finish' : 'study',
    answers
  )

  const retrySend = sync.issue === 'blocked' && (
    <button type='button' onClick={reviews.retry}>
      Повторить отправку
    </button>
  )
  const saving = sync.pending > 0 && (sync.issue !== '' || full) && (
    <div className='study-sync'>
      <output className='study-notice'>
        {sync.issue === 'offline'
          ? 'Нет сети. Отправим оценки при подключении.'
          : sync.issue === 'blocked'
            ? 'Оценки не отправлены. Проверьте доступ.'
            : sync.issue === 'retry'
              ? 'Повторим отправку автоматически.'
              : ''}
        {full && ' Очередь заполнена. Дождитесь отправки.'}
      </output>
      {!card && retrySend}
    </div>
  )

  const undoButton = last && !pending && (
    <button
      type='button'
      className='study-quiet study-undo'
      aria-keyshortcuts={undoShortcut === '⌘Z' ? 'Meta+Z' : 'Control+Z'}
      onClick={() => undo()}
    >
      <Icon name='undo' />
      Отменить оценку
      <kbd aria-hidden='true'>{undoShortcut}</kbd>
    </button>
  )

  if (catalogDeck !== null)
    return (
      <section className='flashcards' aria-label='Карточки для запоминания'>
        <FlashcardCatalog
          decks={data.decks}
          deck={catalogDeck}
          onDeckChange={(nextDeck) => {
            const url = new URL(location.href)
            url.searchParams.set('deck', nextDeck)
            history.replaceState(history.state, '', url)
            setCatalogDeck(nextDeck)
          }}
          trackDelete={trackDelete}
          onBack={() => {
            if (history.state?.flashcardCatalog) {
              history.back()
            } else {
              const url = new URL(location.href)
              url.searchParams.delete('deck')
              history.replaceState(history.state, '', url)
              updateCatalog(null)
            }
          }}
        />
      </section>
    )

  return (
    <section
      ref={section}
      className='flashcards'
      aria-label='Карточки для запоминания'
    >
      <output className='study-announcement' aria-atomic='true'>
        {card && (
          <span key={`${card.id}:${card.revision}:${revealed}`}>
            {revealed ? `Ответ. ${card.back}` : `Вопрос. ${card.front}`}
          </span>
        )}
      </output>
      {deck === undefined && saving}
      {deck === undefined ? (
        <FlashcardDecks
          mode={preference}
          onModeChange={chooseMode}
          data={data}
          busy={busy}
          loadingDeck={action?.type === 'load' ? action : undefined}
          syncPending={sync.pending}
          activityDiary={
            diaryAvailable ? (
              <FlashcardActivityDiary
                {...diary}
                readMonth={readFlashcardActivityMonth}
                pending={sync.pending}
                pendingAnswerTimes={sync.pendingAnswerTimes}
                plannedRemaining={data.due > 0}
              />
            ) : undefined
          }
          decksHeading={decksHeading}
          onSelect={select}
          onCatalog={(nextDeck, href) => {
            history.pushState(
              { flashcardCatalog: true, flashcardCatalogOrigin: nextDeck },
              '',
              href
            )
            updateCatalog(nextDeck)
          }}
          onImport={() => setImporting(true)}
        />
      ) : (
        <FlashcardSession
          mode={mode}
          onPractice={() => select(deck, 'practice')}
          deck={deck}
          card={card}
          remaining={remaining}
          skipped={skipped}
          answers={answers}
          activity={diaryAvailable && diary.fresh ? diary.activity : undefined}
          activityStatus={diary.fresh ? diary.status : 'loading'}
          activityPending={sync.pending > 0}
          studyRoundId={studyRoundId}
          roundId={roundId}
          shownRewards={shownRewards}
          data={data}
          revealed={revealed}
          hintShown={hintShown}
          onToggleHint={toggleHint}
          ratingDisabled={ratingDisabled}
          deleteDisabled={deleteDisabled}
          busy={busy}
          pending={pending}
          full={full}
          complete={complete}
          finishSchedule={finishSchedule}
          saving={saving}
          retrySend={retrySend}
          undoButton={undoButton}
          heading={heading}
          completion={completion}
          finishButton={finishButton}
          revealButton={revealButton}
          onBack={() => select()}
          onRate={rate}
          onFlip={flip}
          onDelete={confirmDelete}
          onRatingPointerDown={pressCard}
          onRatingClickCapture={captureRatingClick}
          onContinueNew={continueNew}
          onContinue={() => select(deck, mode)}
        />
      )}
      {deleting && (
        <FlashcardDeleteDialog
          card={deleting}
          onClose={() => setDeleting(undefined)}
          onDeleted={() => deleted(deleting)}
        />
      )}
      {importing && (
        <FlashcardImportDialog
          decks={data.decks.map((item) => item.deck)}
          onClose={() => setImporting(false)}
          onImport={importFlashcards}
          onImported={imported}
        />
      )}
      {error && (
        <div className='study-error'>
          <p role='alert'>{error}</p>
          <button type='button' onClick={retry}>
            {pending?.rating === 'undo'
              ? 'Повторить отмену'
              : pending
                ? 'Повторить сохранение'
                : deck === undefined
                  ? 'Повторить загрузку'
                  : 'Обновить очередь'}
          </button>
        </div>
      )}
    </section>
  )
}
