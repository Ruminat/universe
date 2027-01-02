import { useEffect, useState } from 'react'
import type {
  FlashcardActivity,
  FlashcardActivityDay
} from '../lib/flashcard-activity-api'

export type ReadFlashcardMonth = (
  month: string,
  signal: AbortSignal
) => Promise<FlashcardActivityDay[]>

type Loaded = { month: string; days: FlashcardActivityDay[] | undefined }

// The summary already has the last 28 days; only older dates need a request.
export function useFlashcardMonthDays(
  activity: FlashcardActivity,
  month: string,
  readMonth: ReadFlashcardMonth
) {
  const [loaded, setLoaded] = useState<Loaded>()
  const [attempt, setAttempt] = useState(0)
  const [oldest] = activity.days
  const complete = !oldest?.tracked || month + '-01' >= oldest.date

  useEffect(() => {
    if (complete) return
    const lifecycle = new AbortController()
    const { signal } = lifecycle
    readMonth(month, AbortSignal.any([signal, AbortSignal.timeout(10_000)]))
      .then((days) => {
        if (!signal.aborted) setLoaded({ month, days })
      })
      .catch(() => {
        if (signal.aborted) return
        setLoaded((previous) =>
          previous?.month === month && previous.days
            ? previous
            : { month, days: undefined }
        )
      })
    return () => lifecycle.abort()
  }, [activity, attempt, complete, month, readMonth])

  const current = loaded?.month === month ? loaded : undefined
  return {
    days: [...(current?.days ?? []), ...activity.days],
    failed: !complete && current !== undefined && !current.days,
    retry: () => {
      setLoaded(undefined)
      setAttempt((value) => value + 1)
    }
  }
}
