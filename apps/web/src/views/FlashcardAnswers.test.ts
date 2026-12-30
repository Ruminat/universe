import { describe, expect, it } from 'vitest'
import { answerCheer, sessionResult, type Answer } from './FlashcardAnswers'

// «+» — помню, «-» — не помню; у каждого ответа своя карточка.
function answers(ratings: string): Answer[] {
  return Array.from(ratings, (sign, id) => ({
    id,
    rating: sign === '+' ? 'remember' : 'again'
  }))
}

describe('answerCheer', () => {
  it('shows a streak from the third remembered card', () => {
    expect(answerCheer([])).toBeUndefined()
    expect(answerCheer(answers('++'))).toBeUndefined()
    expect(answerCheer(answers('-+++'))).toEqual({
      text: 'Серия · 3',
      milestone: false
    })
  })

  it('marks every fifth card and stays silent after a miss', () => {
    expect(answerCheer(answers('+++++'))?.milestone).toBe(true)
    expect(answerCheer(answers('++++++'))?.milestone).toBe(false)
    expect(answerCheer(answers('+++++-'))).toBeUndefined()
  })

  it('celebrates a card remembered after a miss', () => {
    const missed = answers('-+')
    expect(answerCheer([...missed, { id: 0, rating: 'remember' }])?.text).toBe(
      'Вспомнилось!'
    )
  })
})

describe('sessionResult', () => {
  it('summarizes the session', () => {
    expect(
      sessionResult([...answers('-+++'), { id: 0, rating: 'remember' }])
    ).toMatchObject({ percent: 80, best: 4, recovered: 1 })
  })

  it('praises a session without misses', () => {
    expect(sessionResult(answers('+++++')).praise).toBe('Ни одной осечки')
    expect(sessionResult(answers('++++-')).praise).not.toBe('Ни одной осечки')
  })
})
