// Низ окна секрета: статус, отмена и сохранение.
import { Button, Tooltip, TooltipTrigger } from 'react-aria-components'
import { saveShortcut } from './ui'
import type { SecretFormStatus } from './SecretForm'

export function SecretDialogFoot({
  status,
  step,
  busy,
  onRestore,
  onClose
}: {
  status: SecretFormStatus
  step: 'type' | 'form'
  busy: boolean
  onRestore: () => void
  onClose: () => void
}) {
  return (
    <footer className='sd-foot'>
      <output className={`sd-status${status?.bad ? ' bad' : ''}`}>
        {status?.text}
        {status?.undo && (
          <>
            {' '}
            <Button className='link' data-act='undo' onPress={onRestore}>
              Вернуть
            </Button>
          </>
        )}
      </output>
      <span className='sp' />
      <Button className='link' onPress={onClose}>
        Отмена
      </Button>
      {step === 'form' && (
        <TooltipTrigger delay={600} closeDelay={0}>
          <Button type='submit' isPending={busy}>
            Сохранить
          </Button>
          <Tooltip className='vs-tip' offset={6}>
            {saveShortcut}
          </Tooltip>
        </TooltipTrigger>
      )}
    </footer>
  )
}
