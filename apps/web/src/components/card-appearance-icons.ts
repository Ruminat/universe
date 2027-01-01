export function pinOpenedCardIcon<T extends { n: string }>(
  matches: readonly T[],
  openedIcon: string | undefined,
  query: string
): readonly T[] {
  if (!openedIcon || query.trim()) return matches
  const pinned = matches.find((entry) => entry.n === openedIcon)
  if (!pinned) return matches
  return [pinned, ...matches.filter((entry) => entry.n !== openedIcon)]
}
