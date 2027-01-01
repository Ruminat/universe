import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type CSSProperties
} from 'react'
import Markdown from 'react-markdown'
import { SafeMarkdownLink } from '../../components/SafeMarkdownLink'
import { useCardIconPath } from '../../components/use-card-icon'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { Button } from 'react-aria-components'
import { cardColorToken, isCardColor } from '../../lib/card-appearance'
import { privateFetch } from '../../lib/private-api'
import {
  deletePrivateCard,
  type Card,
  type VaultAppearance
} from '../../lib/vault-setup'
import AppearanceDialog from './Appearance'
import DeleteConfirmation from './DeleteConfirmation'

const CardAppearanceDialog = lazy(
  () => import('../../components/CardAppearanceDialog')
)

export type NoteDocument = { rev: number; blob: string }

const markdown = unified().use(remarkParse)

type MarkdownNode = {
  type: string
  value?: string
  children?: readonly MarkdownNode[]
}

function visibleContent(node: MarkdownNode): boolean {
  if (node.type === 'thematicBreak') return true
  if (node.type === 'html' || node.type === 'definition') return false
  return !!node.value?.trim() || node.children?.some(visibleContent) === true
}

export default function Note({
  card,
  endpoint,
  draft,
  initialDocument,
  saved,
  appearanceSaved,
  cancel,
  removed,
  savedCopy
}: {
  card: Card
  endpoint: string
  draft: boolean
  initialDocument: NoteDocument | null | undefined
  saved: (appearance?: VaultAppearance) => void
  appearanceSaved: (appearance: VaultAppearance) => void
  cancel: () => void
  removed: () => void
  savedCopy: (id: string) => void
}) {
  const [doc, setDoc] = useState<NoteDocument>(
    initialDocument ?? { rev: 0, blob: '' }
  )
  const [text, setText] = useState('')
  const [edit, setEdit] = useState(draft)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(
    initialDocument === undefined
      ? 'Не удалось загрузить заметку. Обнови страницу.'
      : ''
  )
  const [deleting, setDeleting] = useState(false)
  const [editingAppearance, setEditingAppearance] = useState(false)
  const [preview, setPreview] = useState<VaultAppearance>({})
  const [copyId, setCopyId] = useState('')
  const [lifetime] = useState(() => new AbortController())
  const field = useRef<HTMLTextAreaElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const [appearanceOpener, setAppearanceOpener] =
    useState<HTMLButtonElement | null>(null)
  const pendingFocus = useRef<'field' | 'button' | null>(draft ? 'field' : null)
  const appearance = draft ? preview : card
  const customColor = isCardColor(appearance.color)
    ? appearance.color
    : undefined
  const iconPath = useCardIconPath(appearance.icon)
  const effectiveTitle = appearance.name?.trim() || 'Заметка'
  const pageId = card.pageId
  useEffect(() => {
    const target = pendingFocus.current
    if (!target) return
    const node = target === 'field' ? field.current : editButton.current
    if (!node) return
    pendingFocus.current = null
    node.focus()
  }, [edit])
  useEffect(() => () => lifetime.abort(), [lifetime])
  async function save() {
    if (!visibleContent(markdown.parse(text))) {
      setError('Добавь видимый текст. HTML и изображения в заметках скрыты.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const baseTarget = copyId ? `/api/v1/cards/markdown/${copyId}` : endpoint
      const creating = Boolean(copyId) || doc.rev === 0
      const target =
        creating && pageId
          ? `${baseTarget}?pageId=${encodeURIComponent(pageId)}`
          : baseTarget
      const body: { rev: number; blob: string; appearance?: VaultAppearance } =
        {
          rev: copyId ? 0 : doc.rev,
          blob: text
        }
      const nextAppearance: VaultAppearance | undefined = creating
        ? {
            name: appearance.name?.trim() ?? '',
            icon: appearance.icon?.trim() ?? '',
            color: appearance.color?.trim() ?? ''
          }
        : undefined
      if (
        nextAppearance &&
        (nextAppearance.name || nextAppearance.icon || nextAppearance.color)
      ) {
        body.appearance = nextAppearance
      }
      const r = await privateFetch(target, {
        signal: lifetime.signal,
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      if (r.status === 409) {
        const current = (await r.json()) as Partial<NoteDocument>
        if (
          typeof current.rev === 'number' &&
          typeof current.blob === 'string'
        ) {
          if (copyId) {
            if (current.rev && current.blob === text) savedCopy(copyId)
            else setError('Не удалось сохранить копию заметки.')
            return
          }
          if (current.rev === 0 && !draft) {
            setCopyId(crypto.randomUUID().replaceAll('-', ''))
            setError(
              'Заметка удалена на другом устройстве. Можно сохранить правки в новой заметке.'
            )
            return
          }
          setDoc({ rev: current.rev, blob: current.blob })
          setError(
            'Заметка изменилась на другом устройстве. Твои правки пока в редакторе. Нажми «Сохранить», чтобы записать их.'
          )
          return
        }
      }
      if (!r.ok) throw new Error('save failed')
      const { rev } = (await r.json()) as NoteDocument
      if (copyId) {
        savedCopy(copyId)
        return
      }
      setDoc({ rev, blob: text })
      pendingFocus.current = 'button'
      setEdit(false)
      saved(nextAppearance)
    } catch {
      if (!lifetime.signal.aborted)
        setError(
          'Не удалось сохранить заметку. Скопируй текст и обнови страницу.'
        )
    } finally {
      setBusy(false)
    }
  }
  return (
    <article
      className='vs note'
      aria-label={appearance.name?.trim() || 'Markdown-заметка'}
      data-color={customColor}
      style={
        customColor
          ? ({
              '--tok': `var(${cardColorToken(customColor)})`
            } as CSSProperties)
          : undefined
      }
    >
      <header className='note-head'>
        <span className='note-title' dir='auto'>
          {iconPath && (
            <svg className='note-icon' viewBox='0 0 256 256' aria-hidden='true'>
              <path d={iconPath} fill='currentColor' />
            </svg>
          )}
          {effectiveTitle}
        </span>
        <button
          type='button'
          className='fold-customize note-customize'
          data-appearance-opener={card.id}
          aria-label={`Настроить «${effectiveTitle}»`}
          title='Название, иконка и цвет'
          onClick={(event) => {
            setAppearanceOpener(event.currentTarget)
            setEditingAppearance(true)
          }}
        >
          <svg viewBox='0 0 256 256' aria-hidden='true'>
            <path
              d='M200.77,53.89A103.27,103.27,0,0,0,128,24h-1.07A104,104,0,0,0,24,128c0,43,26.58,79.06,69.36,94.17A32,32,0,0,0,136,192a16,16,0,0,1,16-16h46.21a31.81,31.81,0,0,0,31.2-24.88,104.43,104.43,0,0,0,2.59-24A103.28,103.28,0,0,0,200.77,53.89Zm13,93.71A15.89,15.89,0,0,1,198.21,160H152a32,32,0,0,0-32,32,16,16,0,0,1-21.31,15.07C62.49,194.3,40,164,40,128a88,88,0,0,1,87.09-88h.9a88.35,88.35,0,0,1,88,87.25A88.86,88.86,0,0,1,213.81,147.6ZM140,76a12,12,0,1,1-12-12A12,12,0,0,1,140,76ZM96,100A12,12,0,1,1,84,88,12,12,0,0,1,96,100Zm0,56a12,12,0,1,1-12-12A12,12,0,0,1,96,156Zm88-56a12,12,0,1,1-12-12A12,12,0,0,1,184,100Z'
              fill='currentColor'
            />
          </svg>
        </button>
      </header>
      {edit ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <label>
            Markdown-заметка
            <textarea
              ref={field}
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={busy}
              placeholder='Текст с **выделением**'
              required
            />
          </label>
          <div className='line'>
            <Button type='submit' isDisabled={busy || !text.trim()}>
              {copyId ? 'Сохранить копию' : 'Сохранить'}
            </Button>
            <Button
              className='link'
              isDisabled={busy}
              onPress={() => {
                if (draft) cancel()
                else if (copyId) removed()
                else {
                  pendingFocus.current = 'button'
                  setError('')
                  setEdit(false)
                }
              }}
            >
              Отмена
            </Button>
          </div>
        </form>
      ) : (
        doc.rev > 0 && (
          <>
            {visibleContent(markdown.parse(doc.blob)) ? (
              <Markdown
                skipHtml
                disallowedElements={['img']}
                components={{ a: SafeMarkdownLink }}
              >
                {doc.blob}
              </Markdown>
            ) : (
              <p className='muted'>В заметке нет видимого текста.</p>
            )}
            <div className='line'>
              <Button
                ref={editButton}
                className='link'
                onPress={() => {
                  pendingFocus.current = 'field'
                  setText(doc.blob)
                  setEdit(true)
                }}
              >
                Изменить заметку
              </Button>
              <Button className='link' onPress={() => setDeleting(true)}>
                Удалить заметку
              </Button>
            </div>
          </>
        )
      )}
      {error && <p role='alert'>{error}</p>}
      {editingAppearance &&
        (draft ? (
          <Suspense fallback={null}>
            <CardAppearanceDialog
              dialogTitle='Название, иконка и цвет заметки'
              titleLabel='Название заметки'
              defaultTitle='Заметка'
              defaultColor='plain'
              defaultIconLabel='Без иконки'
              maxTitleLength={64}
              opener={appearanceOpener}
              openerKey={card.id}
              initial={{
                title: preview.name ?? '',
                icon: preview.icon || undefined,
                color: isCardColor(preview.color) ? preview.color : undefined
              }}
              onSave={(next) => {
                setPreview({
                  name: next.title ?? '',
                  icon: next.icon ?? '',
                  color: next.color ?? ''
                })
              }}
              onClose={() => setEditingAppearance(false)}
            />
          </Suspense>
        ) : (
          <AppearanceDialog
            dialogTitle='Название, иконка и цвет заметки'
            titleLabel='Название заметки'
            defaultTitle='Заметка'
            defaultColor='plain'
            defaultIconLabel='Без иконки'
            initial={{
              name: card.name ?? '',
              icon: card.icon ?? '',
              color: card.color ?? ''
            }}
            endpoint={endpoint}
            saved={appearanceSaved}
            close={() => setEditingAppearance(false)}
          />
        ))}
      {deleting && (
        <DeleteConfirmation
          title='Удалить Markdown-заметку?'
          close={() => setDeleting(false)}
          remove={async (signal) => {
            await deletePrivateCard(endpoint, doc.rev, signal)
            removed()
          }}
        />
      )}
    </article>
  )
}
