import { useEffect, useState } from 'react'
import {
  getFoldState,
  onFoldState,
  recordFoldState,
  type FoldState
} from '../../lib/fold-state'
import { mayMigrateLegacyStorage } from '../../lib/private-api'

// Свёрнутые группы — в общем состоянии сайта (синхронизируется между устройствами): ключ — случайный id группы,
// названия групп на сервер не попадают. Значение, как у блоков, — «раскрыта ли»
const GROUP_PREFIX = 'secrets.group.'
const LEGACY_FOLDED_KEY = 'universe:vault-folded'

function foldedGroups(s: FoldState) {
  return new Set(
    Object.keys(s)
      .filter((k) => k.startsWith(GROUP_PREFIX) && s[k] === false)
      .map((k) => k.slice(GROUP_PREFIX.length))
  )
}

function sameSet(a: Set<string>, b: Set<string>) {
  return a.size === b.size && [...a].every((x) => b.has(x))
}

// Раньше свёрнутые группы хранились только на этом устройстве — переносим их в общее состояние один раз
function migrateLegacyFolded() {
  if (!mayMigrateLegacyStorage()) return
  const old = localStorage.getItem(LEGACY_FOLDED_KEY)
  if (old === null) return
  localStorage.removeItem(LEGACY_FOLDED_KEY)
  try {
    const ids = JSON.parse(old) as string[]
    if (ids.length)
      recordFoldState(
        Object.fromEntries(ids.map((id) => [GROUP_PREFIX + id, false]))
      )
  } catch {}
}

export function useFoldedGroups() {
  const [folded, setFolded] = useState<Set<string>>(() =>
    foldedGroups(getFoldState())
  )

  // Группы свернули или раскрыли на другом устройстве
  useEffect(() => {
    const unsubscribe = onFoldState((s) => {
      const next = foldedGroups(s)
      setFolded((cur) => (sameSet(cur, next) ? cur : next))
    })
    migrateLegacyFolded()
    return unsubscribe
  }, [])

  function updateFolded(next: Set<string>) {
    const changes: FoldState = {}
    for (const id of new Set([...folded, ...next]))
      if (folded.has(id) !== next.has(id))
        changes[GROUP_PREFIX + id] = !next.has(id)
    setFolded(next)
    recordFoldState(changes)
  }

  return [folded, updateFolded] as const
}
