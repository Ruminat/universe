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
    return { text: `Помню подряд · ${streak}`, milestone: true }
  const previous = answers.slice(0, -1).findLast(({ id }) => id === last.id)
  if (previous?.rating === 'again')
    return { text: 'Вспомнилось!', milestone: false }
  if (streak >= visibleStreak)
    return { text: `Помню подряд · ${streak}`, milestone: false }
  return undefined
}

export function sessionResult(answers: Answer[]) {
  const total = answers.length
  const remembered = answers.filter(
    ({ rating }) => rating === 'remember'
  ).length
  const recovered = recoveredCards(answers)
  const perfect = total > 0 && remembered === total
  const strong = remembered >= 4 && remembered * 5 >= total * 4
  const praise = perfect
    ? 'Вот это раунд!'
    : strong
      ? 'Ого, почти всё вспомнили!'
      : recovered > 0
        ? 'А вот и вспомнилось!'
        : remembered > 0
          ? 'Есть, вспомнили!'
          : 'Вы дошли до конца!'
  return {
    remembered,
    percent: total ? Math.round((remembered / total) * 100) : 0,
    best: bestStreak(answers),
    recovered,
    praise,
    perfect,
    highlight: perfect || strong
  }
}
