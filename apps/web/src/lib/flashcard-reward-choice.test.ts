import { describe, expect, it } from 'vitest'
import {
  chooseReward,
  flashcardRewardKey,
  type FlashcardReward
} from './flashcard-reward-choice'

function reward(kind: FlashcardReward['kind'], threshold: number | null) {
  return {
    kind,
    threshold,
    id: `${kind}.${threshold}`,
    date: '2026-06-07',
    roundId: 'round'
  }
}

describe('chooseReward', () => {
  it('prioritizes first finish and keeps at most one reward of each kind', () => {
    const first = reward('firstFinish', null)
    const week = reward('streak', 7)
    const volume = reward('volume', 25)
    const rewards = Object.freeze([
      reward('volume', 5),
      week,
      reward('volume', 10),
      first,
      volume,
      volume
    ])
    const expected = { main: first, secondary: [week, volume] }
    expect(chooseReward(rewards, 'round', new Set())).toEqual(expected)
    expect(chooseReward(rewards.toReversed(), 'round', new Set())).toEqual(
      expected
    )
  })

  it('filters already shown rewards and facts belonging to another round', () => {
    const shown = reward('volume', 25)
    const again = { ...shown, date: '2026-06-08' }
    const otherRound = { ...reward('firstFinish', null), roundId: 'other' }
    expect(
      chooseReward(
        [shown, again, otherRound],
        'round',
        new Set([flashcardRewardKey(shown)])
      )
    ).toEqual({ main: again, secondary: [] })
    expect(chooseReward([otherRound], 'round', new Set())).toEqual({
      main: null,
      secondary: []
    })
  })

  it('remembers one-time rewards even when their dates are recalculated', () => {
    const first = reward('firstFinish', null)
    const corrected = { ...first, date: '2026-06-08' }
    expect(
      chooseReward([corrected], 'round', new Set([flashcardRewardKey(first)]))
    ).toEqual({ main: null, secondary: [] })
  })
})
