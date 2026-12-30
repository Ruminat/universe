import type { Rating } from './FlashcardStudy'

export type Answer = { id: number; rating: Rating }

const visibleStreak = 3
const milestoneStep = 5

function currentStreak(answers: Answer[]) {
  const lastMiss = answers.findLastIndex(({ rating }) => rating === 'again')
  return answers.length - 1 - lastMiss
}

function bestStreak(answers: Answer[]) {
  let best = 0
  let streak = 0
  for (const { rating } of answers) {
    streak = rating === 'remember' ? streak + 1 : 0
    best = Math.max(best, streak)
  }
  return best
}

// Cards missed earlier in the session and remembered on a later attempt.
function recoveredCards(answers: Answer[]) {
  const missed = new Set<number>()
  const recovered = new Set<number>()
  for (const { id, rating } of answers) {
    if (rating === 'again') missed.add(id)
    else if (missed.has(id)) recovered.add(id)
  }
  return recovered.size
}

export function answerCheer(answers: Answer[]) {
  const last = answers.at(-1)
  if (last?.rating !== 'remember') return undefined
  const streak = currentStreak(answers)
  if (streak % milestoneStep === 0)
    return { text: `Серия · ${streak}`, milestone: true }
  const previous = answers.slice(0, -1).findLast(({ id }) => id === last.id)
  if (previous?.rating === 'again')
    return { text: 'Вспомнилось!', milestone: false }
  if (streak >= visibleStreak)
    return { text: `Серия · ${streak}`, milestone: false }
  return undefined
}

const praises = ['Отличная работа', 'Дело сделано', 'Так держать', 'Есть!']

export function sessionResult(answers: Answer[]) {
  const total = answers.length
  const remembered = answers.filter(
    ({ rating }) => rating === 'remember'
  ).length
  return {
    percent: total ? Math.round((remembered / total) * 100) : 0,
    best: bestStreak(answers),
    recovered: recoveredCards(answers),
    praise:
      total >= milestoneStep && remembered === total
        ? 'Ни одной осечки'
        : praises[total % praises.length]
  }
}
