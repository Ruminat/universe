export type FlashcardReward = {
  id: string
  date: string
  kind: 'firstFinish' | 'streak' | 'volume' | 'record' | 'total'
  threshold: number | null
}

function priority(reward: FlashcardReward) {
  switch (reward.kind) {
    case 'firstFinish':
      return 0
    case 'streak':
      return (reward.threshold ?? 0) >= 7 ? 1 : 5
    case 'volume':
      return (reward.threshold ?? 0) >= 25 ? 2 : 6
    case 'record':
      return 3
    case 'total':
      return 4
    default:
      return Infinity
  }
}

export function flashcardRewardKey(reward: FlashcardReward) {
  switch (reward.kind) {
    case 'streak':
    case 'volume':
    case 'record':
      return `${reward.id}:${reward.date}`
    default:
      return reward.id
  }
}

export function chooseReward(
  rewards: readonly (FlashcardReward & { roundId: string })[],
  roundId: string,
  shown: ReadonlySet<string>
) {
  const chosen: FlashcardReward[] = []
  const bestFirst = rewards
    .filter(
      (reward) =>
        reward.roundId === roundId &&
        priority(reward) !== Infinity &&
        !shown.has(flashcardRewardKey(reward))
    )
    .sort(
      (a, b) =>
        priority(a) - priority(b) ||
        (b.threshold ?? 0) - (a.threshold ?? 0) ||
        (flashcardRewardKey(a) < flashcardRewardKey(b)
          ? -1
          : flashcardRewardKey(a) === flashcardRewardKey(b)
            ? 0
            : 1)
    )
  for (const reward of bestFirst) {
    if (chosen.some(({ kind }) => kind === reward.kind)) continue
    chosen.push(reward)
    if (chosen.length === 3) break
  }
  const [main = null, ...secondary] = chosen
  return { main, secondary }
}
