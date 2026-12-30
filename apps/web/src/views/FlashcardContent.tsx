import { useEffect, useRef, useState } from 'react'
import { requestPrivate } from '../lib/private-api'

type Illustration = {
  alt: string
  side?: 'front' | 'back'
  caption?: string
  width: number
  height: number
}

type Example = {
  text: string
  highlight?: string
  translation?: string
}

export type Card = {
  id: number
  deck: string
  front: string
  back: string
  accent?: string
  pronunciation?: string
  hint?: string
  image?: Illustration
  examples?: Example[]
  note?: string
}

async function readImage(id: number, signal: AbortSignal) {
  const response = await requestPrivate(`/api/v1/flashcards/${id}/image`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)])
  })
  const { type, base64 } = await response.json()
  if (type !== 'image/png' && type !== 'image/jpeg')
    throw new Error('Unsupported illustration format')
  return `data:${type};base64,${base64}`
}

export function IllustrationView({
  id,
  image
}: {
  id: number
  image: Illustration
}) {
  const figure = useRef<HTMLElement>(null)
  const [src, setSrc] = useState<string | null>()
  useEffect(() => {
    if (src !== undefined) return
    const controller = new AbortController()
    // Off-screen cards and hidden answers need no image requests.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        observer.disconnect()
        void readImage(id, controller.signal)
          .then((data) => {
            if (!controller.signal.aborted) setSrc(data)
          })
          .catch(() => {
            if (!controller.signal.aborted) setSrc(null)
          })
      },
      { rootMargin: '160px' }
    )
    observer.observe(figure.current!)
    return () => {
      controller.abort()
      observer.disconnect()
    }
  }, [id, src])

  return (
    <figure ref={figure} className='flashcard-image'>
      {src === null ? (
        <div className='flashcard-fallback'>
          <p dir='auto'>{image.alt}</p>
          <button type='button' onClick={() => setSrc(undefined)}>
            Загрузить изображение ещё раз
          </button>
        </div>
      ) : (
        <div
          className='flashcard-frame'
          style={{ aspectRatio: `${image.width}/${image.height}` }}
        >
          {src && (
            <img
              src={src}
              alt={image.alt}
              width={image.width}
              height={image.height}
              onError={() => setSrc(null)}
            />
          )}
        </div>
      )}
      {image.caption && <figcaption dir='auto'>{image.caption}</figcaption>}
    </figure>
  )
}

export function ExampleText({ text, highlight }: Example) {
  if (!highlight) return text
  const start = text.indexOf(highlight)
  if (start < 0) return text
  return (
    <>
      {text.slice(0, start)}
      <mark>{highlight}</mark>
      {text.slice(start + highlight.length)}
    </>
  )
}
