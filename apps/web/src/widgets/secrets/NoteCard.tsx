import { useEffect, useEffectEvent, useState, type ComponentProps } from 'react'
import { requestPrivate } from '../../lib/private-api'
import { CardLoading } from '../../views/content-layout'
import type Note from './Note'
import type { NoteDocument } from './Note'

export default function NoteCard(
  props: Omit<ComponentProps<typeof Note>, 'initialDocument'>
) {
  const { endpoint, removed } = props
  const [startedAsDraft] = useState(props.draft)
  const [loaded, setLoaded] = useState<{
    Editor: typeof Note
    document: NoteDocument | null | undefined
  }>()
  const [failed, setFailed] = useState(false)
  const removeMissing = useEffectEvent(removed)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const document = startedAsDraft
      ? null
      : requestPrivate(endpoint, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)])
        })
          .then((response) => response.json() as Promise<NoteDocument>)
          .catch(() => undefined)
    void Promise.all([import('./Note'), document]).then(
      ([{ default: Editor }, document]) => {
        if (signal.aborted) return
        if (document?.rev === 0) removeMissing()
        else setLoaded({ Editor, document })
      },
      () => {
        if (!signal.aborted) setFailed(true)
      }
    )
    return () => controller.abort()
  }, [endpoint, startedAsDraft])
  if (failed) throw new Error('Unable to load the Markdown editor')
  if (!loaded) return <CardLoading label='Загружаем заметку' open />
  const { Editor, document } = loaded
  return <Editor {...props} initialDocument={document} />
}
