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
      text: 'Помню подряд · 3',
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

  it('praises a perfect, nearly perfect, or difficult session', () => {
    expect(sessionResult(answers('+'))).toMatchObject({
      remembered: 1,
      praise: 'Вот это раунд!',
      perfect: true,
      highlight: true
    })
    expect(sessionResult(answers('++++-'))).toMatchObject({
      remembered: 4,
      praise: 'Ого, почти всё вспомнили!',
      perfect: false,
      highlight: true
    })
    expect(sessionResult(answers('--'))).toMatchObject({
      praise: 'Вы дошли до конца!',
      highlight: false
    })
  })

  it('celebrates remembered and recovered cards separately', () => {
    expect(sessionResult(answers('+--')).praise).toBe('Есть, вспомнили!')
    expect(
      sessionResult([...answers('--'), { id: 0, rating: 'remember' }]).praise
    ).toBe('А вот и вспомнилось!')
  })
})
