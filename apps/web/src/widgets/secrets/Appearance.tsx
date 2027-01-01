import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type Ref
} from 'react'
import {
  CARD_COLORS,
  cardColorToken,
  isCardColor,
  type CardColor
} from '../../lib/card-appearance'
import {
  savePrivateCardAppearance,
  type VaultAppearance
} from '../../lib/vault-setup'
import { useCardIconPath } from '../../components/use-card-icon'
import { Icon } from './ui'

const CardAppearanceDialog = lazy(
  () => import('../../components/CardAppearanceDialog')
)

const legacyIcons = new Set(['key', 'folder', 'star', 'card'] as const)
type LegacyIcon = 'key' | 'folder' | 'star' | 'card'

function isLegacyIcon(icon: string | undefined): icon is LegacyIcon {
  return Boolean(icon && legacyIcons.has(icon as LegacyIcon))
}

export function VaultIcon({ icon }: { icon: string | undefined }) {
  const normalized = icon?.trim() || ''
  const iconPath = useCardIconPath(
    normalized && normalized !== 'lock' ? normalized : undefined
  )
  if (iconPath) {
    return (
      <svg
        className='vc-icon vc-icon-fill'
        viewBox='0 0 256 256'
        aria-hidden='true'
      >
        <path d={iconPath} fill='currentColor' />
      </svg>
    )
  }
  if (isLegacyIcon(normalized)) {
    return <Icon name={normalized} className='vc-icon' />
  }
  return (
    <svg className='vc-icon' viewBox='0 0 16 16' aria-hidden='true'>
      <rect x='3' y='7' width='10' height='7.5' rx='1.5' />
      <path className='vc-shackle-shut' d='M5.5 7V5a2.5 2.5 0 0 1 5 0v2' />
      <path className='vc-shackle-open' d='M5.5 7V5a2.5 2.5 0 0 1 5 0' />
      <path d='M8 10v1.5' />
    </svg>
  )
}

export function AppearanceFields({
  value,
  change,
  disabled,
  nameRef
}: {
  value: VaultAppearance
  change: (value: VaultAppearance) => void
  disabled: boolean
  nameRef: Ref<HTMLInputElement>
}) {
  const nameId = useId()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerOpener, setPickerOpener] = useState<HTMLButtonElement | null>(
    null
  )
  const color = isCardColor(value.color) ? value.color : undefined
  const colorLabel = color
    ? CARD_COLORS.find((item) => item.id === color)?.label
    : undefined

  return (
    <div className='vc-appearance'>
      <div className='field-col'>
        <label htmlFor={nameId}>Название сейфа</label>
        <input
          id={nameId}
          ref={nameRef}
          aria-describedby={nameId + '-hint'}
          dir='auto'
          placeholder='Секреты'
          maxLength={64}
          disabled={disabled}
          value={value.name ?? ''}
          onChange={(event) => change({ ...value, name: event.target.value })}
        />
        <span className='hint' id={nameId + '-hint'}>
          Необязательно. По умолчанию «Секреты».
        </span>
      </div>
      <div className='field-col'>
        <span className='vc-appearance-label'>Иконка и цвет</span>
        <button
          type='button'
          className='vc-appearance-trigger'
          data-appearance-opener='vault-appearance'
          disabled={disabled}
          style={
            color
              ? ({
                  '--acc': `var(${cardColorToken(color)})`
                } as CSSProperties)
              : undefined
          }
          onClick={(event) => {
            setPickerOpener(event.currentTarget)
            setPickerOpen(true)
          }}
        >
          <VaultIcon icon={value.icon} />
          <span>
            {value.icon || colorLabel
              ? [value.icon, colorLabel].filter(Boolean).join(' · ')
              : 'Выбрать иконку и цвет'}
          </span>
        </button>
      </div>
      {pickerOpen && (
        <Suspense fallback={null}>
          <CardAppearanceDialog
            dialogTitle='Название, иконка и цвет сейфа'
            titleLabel='Название сейфа'
            defaultTitle='Секреты'
            defaultColor='red'
            defaultIconLabel='Замок по умолчанию'
            maxTitleLength={64}
            opener={pickerOpener}
            openerKey='vault-appearance'
            initial={{
              title: value.name ?? '',
              icon: value.icon || undefined,
              color
            }}
            onSave={(next) => {
              change({
                name: next.title ?? '',
                icon: next.icon ?? '',
                color: next.color ?? ''
              })
            }}
            onClose={() => setPickerOpen(false)}
          />
        </Suspense>
      )}
    </div>
  )
}

export default function AppearanceDialog({
  dialogTitle = 'Название, иконка и цвет сейфа',
  titleLabel = 'Название сейфа',
  defaultTitle = 'Секреты',
  defaultColor = 'red',
  defaultIconLabel = 'Замок по умолчанию',
  initial,
  endpoint,
  saved,
  close
}: {
  dialogTitle?: string
  titleLabel?: string
  defaultTitle?: string
  defaultColor?: CardColor
  defaultIconLabel?: string
  initial: VaultAppearance
  endpoint: string
  saved: (value: VaultAppearance) => void
  close: () => void
}) {
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  const initialColor = isCardColor(initial.color) ? initial.color : undefined

  return (
    <Suspense fallback={null}>
      <CardAppearanceDialog
        dialogTitle={dialogTitle}
        titleLabel={titleLabel}
        defaultTitle={defaultTitle}
        defaultColor={defaultColor}
        defaultIconLabel={defaultIconLabel}
        maxTitleLength={64}
        initial={{
          title: initial.name ?? '',
          icon: initial.icon || undefined,
          color: initialColor
        }}
        onSave={async (next) => {
          request.current?.abort()
          const controller = new AbortController()
          request.current = controller
          try {
            const appearance = await savePrivateCardAppearance(
              endpoint,
              {
                name: next.title ?? '',
                icon: next.icon ?? '',
                color: next.color ?? ''
              },
              controller.signal
            )
            controller.signal.throwIfAborted()
            saved(appearance)
          } catch (err) {
            if (controller.signal.aborted) return
            throw new Error(
              'Не удалось сохранить оформление. Повтори попытку.',
              { cause: err }
            )
          } finally {
            if (request.current === controller) request.current = null
          }
        }}
        onClose={close}
      />
    </Suspense>
  )
}
