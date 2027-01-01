import { validFoldChanges, type FoldState } from '../lib/fold-state'

// Очередь хранит версию записи: подтверждение снимает только ту версию, которую принял сервер.
export type PendingEntry = { value: boolean; rev: string }
export type PendingQueue = Record<string, PendingEntry>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizedEntry(
  name: string,
  value: boolean,
  rev: string
): [string, PendingEntry] | undefined {
  const valid = validFoldChanges({ [name]: value })
  const next = Object.entries(valid)[0]
  if (!next) return
  return [next[0], { value: next[1], rev }]
}

export function readPendingQueue(key: string | undefined): PendingQueue {
  if (!key) return {}
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) || '{}')
    if (!isRecord(raw)) return {}
    const queue: PendingQueue = {}
    for (const [name, entry] of Object.entries(raw)) {
      if (typeof entry === 'boolean') {
        const next = normalizedEntry(name, entry, '')
        if (next) queue[next[0]] = next[1]
        continue
      }
      if (!isRecord(entry) || typeof entry.value !== 'boolean') continue
      if (typeof entry.rev !== 'string') continue
      const next = normalizedEntry(name, entry.value, entry.rev)
      if (next) queue[next[0]] = next[1]
    }
    return queue
  } catch {
    return {}
  }
}

export function pendingValues(queue: PendingQueue): FoldState {
  return Object.fromEntries(
    Object.entries(queue).map(([name, entry]) => [name, entry.value])
  )
}

export function writePendingQueue(
  key: string | undefined,
  queue: PendingQueue
) {
  try {
    if (!key) return
    if (Object.keys(queue).length)
      localStorage.setItem(key, JSON.stringify(queue))
    else localStorage.removeItem(key)
  } catch {}
}

export function putPending(
  queue: PendingQueue,
  changes: FoldState
): PendingQueue {
  const next = { ...queue }
  for (const [name, value] of Object.entries(changes))
    next[name] = { value, rev: crypto.randomUUID() }
  return next
}

export function ackPendingQueue(
  queue: PendingQueue,
  sent: PendingQueue
): PendingQueue {
  const next = { ...queue }
  for (const [name, entry] of Object.entries(sent))
    if (next[name]?.rev === entry.rev) delete next[name]
  return next
}

export function takePendingBatch(
  queue: PendingQueue,
  size: number
): PendingQueue {
  return Object.fromEntries(Object.entries(queue).slice(0, size))
}

export async function withPendingLock(
  key: string | undefined,
  task: () => void
) {
  const name = `${key ?? 'folds-pending'}:queue`
  if (!navigator.locks) {
    task()
    return
  }
  await navigator.locks.request(name, () => {
    task()
  })
}
