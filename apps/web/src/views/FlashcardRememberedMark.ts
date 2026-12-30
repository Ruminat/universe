// A brief check in the empty strip at the top of the card. It belongs to the
// section, so the next card can replace the rated one without interrupting it.
export function showRememberedMark(section: HTMLElement | null) {
  const card = section?.querySelector('.study-viewport .flashcard')
  if (!section || !card) return
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  section.querySelector('.study-remembered')?.remove()

  const mark = document.createElement('div')
  mark.className = 'study-remembered'
  mark.setAttribute('aria-hidden', 'true')
  mark.innerHTML =
    '<svg viewBox="0 0 24 24"><path pathLength="100" d="m6 12.5 4 4L18 8"/></svg>'
  const top =
    card.getBoundingClientRect().top - section.getBoundingClientRect().top
  mark.style.top = `${top + 10}px`
  mark.addEventListener('animationend', (event) => {
    if (event.target === mark) mark.remove()
  })
  section.append(mark)
}
