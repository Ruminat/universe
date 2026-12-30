const iconPathCache = new Map<string, string>()
let catalogPromise: Promise<void> | undefined

export function rememberCardIcon(name: string, d: string): void {
  if (name && d) iconPathCache.set(name, d)
}

export function getCachedCardIconPath(
  name: string | undefined
): string | undefined {
  return name ? iconPathCache.get(name) : undefined
}

export async function loadCardIconPath(
  name: string
): Promise<string | undefined> {
  if (!name) return undefined
  const cached = iconPathCache.get(name)
  if (cached) return cached
  catalogPromise ??= import('./card-icons.generated')
    .then(({ CARD_ICONS }) => {
      for (const entry of CARD_ICONS) {
        iconPathCache.set(entry.n, entry.d)
      }
    })
    .catch((err) => {
      catalogPromise = undefined
      throw err
    })
  await catalogPromise
  return iconPathCache.get(name)
}
