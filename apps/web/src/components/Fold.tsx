import {
  Suspense,
  lazy,
  useState,
  type CSSProperties,
  type ReactNode
} from 'react'
import {
  cardColorToken,
  setCardAppearance,
  type CardColor
} from '../lib/card-appearance'
import { useCardAppearance } from './use-card-appearance'
import './Fold.css'

const CardAppearanceDialog = lazy(() => import('./CardAppearanceDialog'))

// Сворачиваемый блок в духе code folding из VS Code.
// id — уникальный ключ, под ним состояние хранится на сервере.
// level 1 — виджет верхнего уровня, level 2 — раздел внутри виджета.
// Слот actions — кнопки справа в заголовке (видны и в свёрнутом блоке, клик по ним не сворачивает).
export interface Props {
  children: ReactNode
  actions?: ReactNode
  id: string
  legacyId?: string | undefined
  title: string
  iconPath?: string | undefined
  summary?: string | undefined
  // Сколько внутри (пунктов, файлов) — число рядом с заголовком (цифры одной ширины)
  count?: number
  // Даты блока (поездки) — рядом с заголовком
  date?: string
  level?: 1 | 2
  // Цвет — смысл блока (тема, вид); plain — служебный блок без своей темы
  color?: CardColor
  open?: boolean
  // id для ссылок вида #anchor: такой блок можно раскрыть и прокрутить к нему
  anchor?: string
}

export default function Fold({
  id,
  legacyId,
  title,
  iconPath,
  summary,
  count,
  date,
  level = 1,
  color = 'blue',
  open = false,
  anchor,
  children,
  actions
}: Props) {
  const bodyId = `fold-body-${id}`
  const appearance = useCardAppearance(id)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerOpener, setPickerOpener] = useState<HTMLButtonElement | null>(
    null
  )
  const effectiveTitle = appearance?.title || title
  const effectiveColor = appearance?.color ?? color
  const effectiveIconPath = appearance?.d ?? iconPath

  return (
    <section
      id={anchor}
      className={`fold fold-l${level} has-actions`}
      data-fold={id}
      data-fold-legacy={legacyId}
      data-fold-default={String(open)}
      data-open={open ? 'true' : 'false'}
      style={
        {
          '--tok': `var(${cardColorToken(effectiveColor)})`
        } as CSSProperties
      }
    >
      <button
        className='fold-head'
        type='button'
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={bodyId}
      >
        <FoldHeaderContent
          {...{
            title: effectiveTitle,
            iconPath: effectiveIconPath,
            count,
            date,
            summary
          }}
        />
      </button>
      <div className='fold-actions'>
        {actions}
        <button
          type='button'
          className='fold-customize'
          data-appearance-opener={id}
          aria-label={`Настроить «${effectiveTitle}»`}
          title='Название, иконка и цвет'
          onClick={(event) => {
            setPickerOpener(event.currentTarget)
            setPickerOpen(true)
          }}
        >
          <svg viewBox='0 0 256 256' aria-hidden='true'>
            <path
              d='M200.77,53.89A103.27,103.27,0,0,0,128,24h-1.07A104,104,0,0,0,24,128c0,43,26.58,79.06,69.36,94.17A32,32,0,0,0,136,192a16,16,0,0,1,16-16h46.21a31.81,31.81,0,0,0,31.2-24.88,104.43,104.43,0,0,0,2.59-24A103.28,103.28,0,0,0,200.77,53.89Zm13,93.71A15.89,15.89,0,0,1,198.21,160H152a32,32,0,0,0-32,32,16,16,0,0,1-21.31,15.07C62.49,194.3,40,164,40,128a88,88,0,0,1,87.09-88h.9a88.35,88.35,0,0,1,88,87.25A88.86,88.86,0,0,1,213.81,147.6ZM140,76a12,12,0,1,1-12-12A12,12,0,0,1,140,76ZM96,100A12,12,0,1,1,84,88,12,12,0,0,1,96,100Zm0,56a12,12,0,1,1-12-12A12,12,0,0,1,96,156Zm88-56a12,12,0,1,1-12-12A12,12,0,0,1,184,100Z'
              fill='currentColor'
            />
          </svg>
        </button>
      </div>
      <div className='fold-body' id={bodyId}>
        <div className='fold-content'>{children}</div>
      </div>
      {pickerOpen && (
        <Suspense fallback={null}>
          <CardAppearanceDialog
            defaultTitle={title}
            defaultColor={color}
            defaultIconPath={iconPath}
            maxTitleLength={120}
            initial={appearance}
            opener={pickerOpener}
            openerKey={id}
            onSave={(next) => {
              setCardAppearance(id, {
                ...(next.title ? { title: next.title } : {}),
                ...(next.icon && next.d ? { icon: next.icon, d: next.d } : {}),
                ...(next.color ? { color: next.color } : {})
              })
            }}
            onClose={() => setPickerOpen(false)}
          />
        </Suspense>
      )}
    </section>
  )
}

export function FoldHeaderContent({
  title,
  iconPath,
  count,
  date,
  summary
}: {
  title: string
  iconPath?: string | undefined
  count?: number | undefined
  date?: string | undefined
  summary?: string | undefined
}) {
  return (
    <>
      <svg className='chev' viewBox='0 0 16 16' aria-hidden='true'>
        <path
          d='M6 4l4 4-4 4'
          fill='none'
          stroke='currentColor'
          strokeWidth='1.5'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
      <span className='fold-text'>
        <span className='fold-title'>
          {iconPath && (
            <svg className='fold-icon' viewBox='0 0 256 256' aria-hidden='true'>
              <path d={iconPath} fill='currentColor' />
            </svg>
          )}
          {title}
        </span>
        {count !== undefined && <span className='fold-count'>{count}</span>}
        {date && <span className='fold-date'>{date}</span>}
        {summary && <span className='fold-summary'>{summary}</span>}
      </span>
    </>
  )
}
