import { useEffect, useRef } from 'react'
import { answerCheer, type Answer } from './FlashcardAnswers'
import { launchConfetti } from './FlashcardConfetti'

function Cheer({ text, milestone }: { text: string; milestone: boolean }) {
  const badge = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!milestone || !badge.current) return undefined
    return launchConfetti(badge.current, 18, 0.45)
  }, [milestone])
  return (
    <span ref={badge} className='study-cheer' data-milestone={milestone}>
      {text}
    </span>
  )
}

export function FlashcardCheer({ answers }: { answers: Answer[] }) {
  const cheer = answerCheer(answers)
  // A new key replays the entrance for each answer.
  return cheer && <Cheer key={answers.length} {...cheer} />
}
