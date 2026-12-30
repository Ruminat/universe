import { useEffect, useState } from 'react'
import {
  getCachedCardIconPath,
  loadCardIconPath
} from '../lib/card-icon-lookup'

export function useCardIconPath(
  iconName: string | undefined
): string | undefined {
  const cached = getCachedCardIconPath(iconName)
  const [resolved, setResolved] = useState<{
    name: string
    d: string | undefined
  }>()

  useEffect(() => {
    if (!iconName || getCachedCardIconPath(iconName)) return
    let active = true
    void loadCardIconPath(iconName)
      .then((d) => {
        if (active) setResolved({ name: iconName, d })
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [iconName])

  if (!iconName) return undefined
  if (cached) return cached
  return resolved?.name === iconName ? resolved.d : undefined
}
