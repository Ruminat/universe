import { useEffect, useId, useRef, useState } from 'react'
import {
  Button,
  Dialog,
  Heading,
  Modal,
  ModalOverlay
} from 'react-aria-components'
import { DeleteConflict } from '../../lib/vault-setup'

export default function DeleteConfirmation({
  title,
  text,
  countdown = false,
  close,
  remove
}: {
  title: string
  text?: string
  countdown?: boolean
  close: () => void
  remove: (signal: AbortSignal) => Promise<void>
}) {
  const [seconds, setSeconds] = useState(countdown ? 3 : 0)
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef<AbortController | null>(null)
  const description = useId()

  useEffect(() => {
    if (!countdown) return
    const timers = [1, 2, 3].map((second) =>
      window.setTimeout(() => setSeconds(3 - second), second * 1000)
    )
    return () => timers.forEach(window.clearTimeout)
  }, [countdown])
  useEffect(() => () => inFlight.current?.abort(), [])

  const disabled = conflict || busy || seconds > 0
  async function confirm() {
    if (disabled || inFlight.current) return
    const controller = new AbortController()
    inFlight.current = controller
    setBusy(true)
    setError('')
    const { signal } = controller
    try {
      await remove(signal)
      if (!signal.aborted) close()
    } catch (err) {
      if (signal.aborted) return
      if (err instanceof DeleteConflict) setConflict(true)
      setError(err instanceof Error ? err.message : 'Не удалось удалить')
    } finally {
      inFlight.current = null
      if (!signal.aborted) setBusy(false)
    }
  }

  return (
    <ModalOverlay
      className='vs-overlay'
      isOpen
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      onOpenChange={(open) => !open && !inFlight.current && close()}
    >
      <Modal className='vs vs-confirm'>
        <Dialog
          role='alertdialog'
          className='vs-confirm-in'
          aria-describedby={description}
        >
          <Heading slot='title'>{title}</Heading>
          <p id={description}>{text ?? 'Это действие нельзя отменить.'}</p>
          {error && (
            <p className='msg bad' role='alert'>
              {error}
            </p>
          )}
          <div className='line end'>
            <Button
              className='link'
              autoFocus
              isDisabled={busy}
              onPress={close}
            >
              Отмена
            </Button>
            <Button
              className={countdown ? 'bad-fill delete-countdown' : 'bad-fill'}
              isDisabled={disabled}
              onPress={() => void confirm()}
            >
              {seconds ? `Удалить (${seconds})` : 'Удалить'}
            </Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
