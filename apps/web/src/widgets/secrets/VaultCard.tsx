import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties
} from 'react'
import { cardColorToken, isCardColor } from '../../lib/card-appearance'
import { getFoldState } from '../../lib/fold-state'
import {
  cardEndpoint,
  type Card,
  type VaultAppearance,
  deletePrivateCard,
  DeleteConflict
} from '../../lib/vault-setup'
import { deviceKey } from '../../lib/vault-device'
import { readVault, type VaultEnvelope } from '../../lib/vault-cache'
import AppearanceDialog, { VaultIcon } from './Appearance'
import DeleteConfirmation from './DeleteConfirmation'
import { VaultPending } from './ui'

const Secrets = lazy(() => import('./Secrets'))

export default function VaultCard({
  card,
  draft,
  expected,
  pinSource,
  saved,
  appearanceSaved,
  cancel,
  removed
}: {
  card: Card
  draft: boolean
  expected: string | undefined
  pinSource: Card | undefined
  saved: (
    dk: string,
    separateKey?: boolean,
    separatePin?: boolean,
    appearance?: VaultAppearance
  ) => void
  appearanceSaved: (appearance: VaultAppearance) => void
  cancel: () => void
  removed: () => void
}) {
  const [open] = useState(() => draft || !!getFoldState()[card.id])
  const [fold, setFold] = useState<HTMLElement | null>(null)
  const [headEl, setHeadEl] = useState<HTMLDivElement | null>(null)
  const [editingAppearance, setEditingAppearance] = useState(false)
  const returnAppearanceFocus = useRef(false)
  useEffect(() => {
    if (editingAppearance || !returnAppearanceFocus.current || !headEl) return
    // The menu item that opened the dialog is gone after the menu closes.
    const frame = requestAnimationFrame(() => {
      returnAppearanceFocus.current = false
      headEl.querySelector<HTMLButtonElement>('.vc-settings')?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [editingAppearance, headEl])
  const [preview, setPreview] = useState<VaultAppearance>({})
  const appearance = draft ? preview : card
  const customColor = isCardColor(appearance.color)
    ? appearance.color
    : undefined
  const deviceOnly = card.kind === 'device'
  // У заблокированного сейфа с ключом на устройстве ПИН находится в шапке.
  // Даже при сохранённом раскрытии тело ему не нужно до действий пользователя.
  const [initialView] = useState<'locked' | 'loading'>(() =>
    !draft && !deviceOnly && deviceKey(expected) ? 'locked' : 'loading'
  )
  const [showPending, setShowPending] = useState(initialView === 'loading')
  const [vaultStatus, setVaultStatus] = useState<'locked' | 'open'>('locked')
  const [isEmpty, setIsEmpty] = useState(initialView !== 'loading')
  const onCardStatus = useCallback(
    (status: 'locked' | 'open', empty: boolean) => {
      setVaultStatus(status)
      setIsEmpty(empty)
    },
    []
  )
  const displayedEnvelope = useRef<VaultEnvelope | null>(null)
  const [deleting, setDeleting] = useState<number>()
  const conflictedRevision = useRef<number | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const onDisplayed = useCallback(
    (envelope: VaultEnvelope | null) => {
      displayedEnvelope.current = envelope
      if (!envelope && !deviceOnly) setDeleting(undefined)
      if (envelope && envelope.rev !== conflictedRevision.current) {
        conflictedRevision.current = null
        setDeleteError('')
      }
    },
    [deviceOnly]
  )
  const preparing = useRef<AbortController | null>(null)
  useEffect(() => () => preparing.current?.abort(), [])
  const focus = useRef<Element | null>(null)
  const bodyId = 'fold-body-' + card.id
  const endpoint = cardEndpoint(card)

  async function prepareDelete() {
    if (preparing.current || (!deviceOnly && !displayedEnvelope.current?.rev))
      return
    setDeleteError('')
    if (conflictedRevision.current !== null)
      return setDeleteError(
        'Открой сейф заново и проверь изменения перед удалением.'
      )
    if (displayedEnvelope.current?.rev)
      return setDeleting(displayedEnvelope.current.rev)
    const controller = new AbortController()
    preparing.current = controller
    const { signal } = controller
    try {
      const envelope = await readVault(endpoint, signal)
      signal.throwIfAborted()
      if (!envelope.rev || !envelope.blob)
        return setDeleteError('Сейф уже удалён. Обнови страницу.')
      setDeleting(displayedEnvelope.current?.rev ?? envelope.rev)
    } catch {
      if (!signal.aborted)
        setDeleteError('Не удалось загрузить сейф. Повтори попытку.')
    } finally {
      preparing.current = null
    }
  }

  async function remove(signal: AbortSignal) {
    if (!deleting) return
    if (!deviceOnly) {
      const envelope = displayedEnvelope.current
      if (!envelope) throw new Error('Сейф заблокирован. Открой его заново.')
      if (envelope.rev !== deleting)
        throw new Error(
          'Сейф изменился. Открой его заново и проверь изменения.'
        )
    }
    signal.throwIfAborted()
    try {
      await deletePrivateCard(endpoint, deleting, signal)
    } catch (err) {
      if (err instanceof DeleteConflict) conflictedRevision.current = deleting
      throw err
    }
    removed()
  }

  return (
    <section
      ref={setFold}
      className='vault-card'
      data-fold={card.id}
      data-fold-default='false'
      data-open={String(open)}
      data-vault={vaultStatus}
      data-empty={String(isEmpty)}
      data-kind={card.kind}
      data-color={customColor}
      style={
        customColor
          ? ({
              '--card-color': `var(${cardColorToken(customColor)})`
            } as CSSProperties)
          : undefined
      }
    >
      <button
        className='fold-head'
        type='button'
        aria-expanded={open}
        aria-controls={bodyId}
        onClickCapture={(event) => {
          if (!fold) return
          const opening = fold.dataset.open === 'true'
          const view =
            fold.querySelector<HTMLElement>('[data-view]')?.dataset.view
          if (opening && !view) {
            setShowPending(true)
            setIsEmpty(false)
          }
          focus.current =
            event.nativeEvent.isTrusted &&
            opening &&
            (!view || view === 'loading')
              ? document.activeElement
              : null
        }}
      >
        <VaultIcon icon={appearance.icon} />
        <span className='vc-title' dir='auto'>
          {appearance.name?.trim() || (draft ? 'Новый сейф' : 'Секреты')}
        </span>
        <span className='vc-badge tag tag-line'>
          {deviceOnly ? 'без ПИН-кода' : 'с ПИН-кодом'}
        </span>
      </button>
      <div className='vs vhead' ref={setHeadEl} />
      <div className='vc-body' id={bodyId}>
        <div className='vc-content'>
          <Suspense
            fallback={showPending ? <VaultPending fold={fold} /> : null}
          >
            <Secrets
              fold={fold}
              headEl={headEl}
              initialView={initialView}
              onCardStatus={onCardStatus}
              onDisplayed={onDisplayed}
              onDelete={() => void prepareDelete()}
              appearance={appearance}
              onPreview={setPreview}
              onEditAppearance={() => setEditingAppearance(true)}
              endpoint={endpoint}
              pageId={card.pageId}
              deviceOnly={deviceOnly}
              expected={expected}
              pinSource={pinSource}
              draft={draft}
              saved={saved}
              cancel={cancel}
              takeOpeningFocus={() => {
                const target = focus.current
                focus.current = null
                return target === document.activeElement
              }}
            />
          </Suspense>
        </div>
      </div>
      {deleteError && (
        <p className='vc-error' role='alert'>
          {deleteError}
        </p>
      )}
      {editingAppearance && (
        <AppearanceDialog
          initial={{
            name: card.name ?? '',
            icon: card.icon ?? '',
            color: card.color ?? ''
          }}
          endpoint={endpoint}
          saved={appearanceSaved}
          close={() => {
            returnAppearanceFocus.current = true
            setEditingAppearance(false)
          }}
        />
      )}
      {deleting && (
        <DeleteConfirmation
          title='Удалить сейф?'
          text='Все записи в этом сейфе будут удалены. Это действие нельзя отменить.'
          countdown
          close={() => setDeleting(undefined)}
          remove={remove}
        />
      )}
    </section>
  )
}
