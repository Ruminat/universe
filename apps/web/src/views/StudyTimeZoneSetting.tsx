import { useEffect, useId, useState, type SubmitEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { fmtDate } from '../lib/format'
import {
  deviceTimeZone,
  FLASHCARD_ACTIVITY_ZONE_CHANGED,
  FlashcardActivityZoneMismatch,
  readFlashcardActivity,
  setFlashcardActivityZone
} from '../lib/flashcard-activity-api'
import { hasPendingReviews, reviewScope } from '../lib/flashcard-storage'
import { PrivateAPIError } from '../lib/private-api'
import { dateLabel } from './FlashcardStudy'
import './study-time-zone-setting.css'

const zones =
  typeof Intl.supportedValuesOf === 'function'
    ? ['UTC', ...Intl.supportedValuesOf('timeZone')]
    : ['UTC']

function StudyTimeZoneSetting({ signal }: { signal: AbortSignal }) {
  const fieldID = useId()
  const optionsID = useId()
  const statusID = useId()
  const [settings, setSettings] = useState<{ revision: number; zone: string }>()
  const [draft, setDraft] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    void readFlashcardActivity(
      undefined,
      AbortSignal.any([signal, AbortSignal.timeout(10_000)])
    ).then(
      (activity) => {
        if (signal.aborted || !activity) return
        setSettings(
          activity.started
            ? { revision: activity.revision, zone: activity.timeZone }
            : { revision: 0, zone: deviceTimeZone() }
        )
      },
      () => {}
    )
  }, [signal])

  if (!settings) return null
  const { revision, zone } = settings
  const timeZone = (draft ?? zone).trim()
  const disabled = saving || !timeZone || timeZone === zone

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled) return
    const scope = reviewScope()
    if (scope && hasPendingReviews(scope)) {
      setNotice('Дождитесь отправки ответов.')
      return
    }
    setSaving(true)
    setNotice('Сохраняем часовой пояс…')
    try {
      await setFlashcardActivityZone(
        revision,
        timeZone,
        AbortSignal.any([signal, AbortSignal.timeout(10_000)])
      )
      document.dispatchEvent(new Event(FLASHCARD_ACTIVITY_ZONE_CHANGED))
      if (signal.aborted) return
      setSettings({ revision: revision + 1, zone: timeZone })
      setDraft(undefined)
      setNotice('Часовой пояс сохранён.')
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof FlashcardActivityZoneMismatch) {
        const dates = `Сейчас даты в этих поясах различаются (${fmtDate(error.currentDate)} и ${fmtDate(error.requestedDate)}).`
        const next = error.nextAllowedAt
          ? ` Попробуйте снова после ${dateLabel.format(new Date(error.nextAllowedAt))}.`
          : ' Выберите пояс с той же календарной датой.'
        setNotice(dates + next)
      } else if (error instanceof PrivateAPIError && error.status === 409) {
        const current = await readFlashcardActivity(
          undefined,
          AbortSignal.any([signal, AbortSignal.timeout(10_000)])
        ).catch(() => undefined)
        if (signal.aborted) return
        if (current?.started)
          setSettings({ revision: current.revision, zone: current.timeZone })
        setNotice(
          'Часовой пояс изменился. Проверьте настройку и попробуйте снова.'
        )
      } else {
        setNotice(
          'Не удалось сохранить часовой пояс. Проверьте название и попробуйте ещё раз.'
        )
      }
    } finally {
      if (!signal.aborted) setSaving(false)
    }
  }

  return (
    <form
      className='study-time-zone-settings'
      onSubmit={(event) => void save(event)}
    >
      <label htmlFor={fieldID}>Часовой пояс</label>
      <div className='study-time-zone-controls'>
        <input
          id={fieldID}
          className='input'
          list={optionsID}
          value={draft ?? zone}
          autoComplete='off'
          spellCheck={false}
          readOnly={saving}
          required
          onChange={(event) => {
            setDraft(event.target.value)
            setNotice('')
          }}
          aria-describedby={statusID}
        />
        <datalist id={optionsID}>
          {zones.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </datalist>
        <button type='submit' disabled={disabled}>
          Сохранить
        </button>
      </div>
      <p className='footnote' id={statusID}>
        Определяет, когда начинается новый день занятий.
      </p>
      <output className='footnote'>{notice}</output>
    </form>
  )
}

export function mountStudyTimeZoneSetting(
  host: HTMLElement,
  signal: AbortSignal
) {
  host.hidden = false
  host.className = 'study-time-zone-slot'
  const root = createRoot(host)
  signal.addEventListener('abort', () => root.unmount(), { once: true })
  root.render(<StudyTimeZoneSetting signal={signal} />)
}
