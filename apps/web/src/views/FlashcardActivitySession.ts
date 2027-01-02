import { useEffect, useEffectEvent, useState } from 'react'
import {
  readFlashcardActivity,
  FLASHCARD_ACTIVITY_ZONE_CHANGED,
  type FlashcardActivity
} from '../lib/flashcard-activity-api'
import { SESSION_ENDED } from '../lib/private-api'
import type { Answer } from './FlashcardAnswers'

type Status = 'loading' | 'ready' | 'error'
type ReviewSync = { readonly pending: number }
type Snapshot = {
  activity: FlashcardActivity | { started: false } | undefined
  status: Status
  source?: {
    roundId: string | undefined
    finishAnswers: readonly Answer[] | undefined
    finishSync: ReviewSync | undefined
    dayUpdate: number
    zoneUpdate: number
  }
}

export function useFlashcardActivity(
  available: boolean,
  roundId: string | undefined,
  sync: ReviewSync,
  screen: 'decks' | 'study' | 'finish',
  answers: readonly Answer[]
) {
  const [snapshot, setSnapshot] = useState<Snapshot>({
    activity: undefined,
    status: 'loading'
  })
  const [zoneUpdate, setZoneUpdate] = useState(0)
  const [dayUpdate, setDayUpdate] = useState(0)
  const hasPending = sync.pending > 0
  const finishAnswers = screen === 'finish' ? answers : undefined
  // A queue flush can change the forecast without changing this round.
  const finishSync = screen === 'finish' ? sync : undefined
  const hasStudyAnswers = screen === 'study' && answers.length > 0

  const needsRefresh = useEffectEvent(() => {
    if (
      snapshot.source?.dayUpdate !== dayUpdate ||
      snapshot.source.zoneUpdate !== zoneUpdate
    )
      return true
    if (screen === 'decks') return true
    if (screen === 'finish') return snapshot.activity?.started !== false
    const activity = snapshot.activity
    return (
      hasStudyAnswers &&
      activity?.started !== false &&
      !activity?.days.some(
        ({ date, answers }) => date === activity.localDate && answers > 0
      )
    )
  })

  useEffect(() => {
    const activity = snapshot.activity
    if (!activity?.started) return
    const delay =
      Date.parse(activity.nextDayAt) - Date.parse(activity.serverNow)
    const timer = window.setTimeout(
      () => setDayUpdate((version) => version + 1),
      Math.max(1000, delay + 250)
    )
    return () => window.clearTimeout(timer)
  }, [snapshot.activity])

  useEffect(() => {
    if (!available) return
    const lifecycle = new AbortController()
    const { signal } = lifecycle
    let reading = false
    const source = { roundId, finishAnswers, finishSync, dayUpdate, zoneUpdate }

    async function refresh() {
      if (
        hasPending ||
        reading ||
        signal.aborted ||
        !navigator.onLine ||
        document.visibilityState !== 'visible'
      )
        return
      reading = true
      try {
        const activity = await readFlashcardActivity(
          roundId,
          AbortSignal.any([signal, AbortSignal.timeout(10_000)])
        )
        if (signal.aborted) return
        setSnapshot({ activity, status: 'ready', source })
      } catch {
        if (!signal.aborted)
          setSnapshot({ activity: undefined, status: 'error', source })
      } finally {
        reading = false
      }
    }

    const onRefresh = () => void refresh()
    document.addEventListener('visibilitychange', onRefresh, { signal })
    window.addEventListener('focus', onRefresh, { signal })
    window.addEventListener('online', onRefresh, { signal })
    document.addEventListener(
      FLASHCARD_ACTIVITY_ZONE_CHANGED,
      () => setZoneUpdate((version) => version + 1),
      { signal }
    )
    document.addEventListener(
      SESSION_ENDED,
      () => {
        lifecycle.abort()
        setSnapshot({ activity: undefined, status: 'loading' })
      },
      { signal }
    )
    if (needsRefresh()) void refresh()
    return () => lifecycle.abort()
  }, [
    available,
    roundId,
    hasPending,
    screen,
    hasStudyAnswers,
    finishAnswers,
    finishSync,
    dayUpdate,
    zoneUpdate
  ])

  const { activity, status, source } = snapshot
  const fresh =
    !hasPending &&
    source !== undefined &&
    source.finishAnswers === finishAnswers &&
    source.finishSync === finishSync &&
    source.roundId === roundId &&
    source.dayUpdate === dayUpdate &&
    source.zoneUpdate === zoneUpdate
  return { activity, status, fresh }
}
