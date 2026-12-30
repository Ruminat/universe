// Экран ключа устройства с QR-кодом для переноса на телефон
import { useEffect, useRef } from 'react'
import qrcode from 'qrcode-generator'
import { Button } from 'react-aria-components'

export default function KeyView({
  device,
  onCopy,
  onDone,
  autoFocus = false
}: {
  device: string
  onCopy: () => void
  onDone: () => void
  autoFocus?: boolean
}) {
  const copy = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (autoFocus) copy.current?.focus()
  }, [autoFocus])
  // В QR — ссылка: открыл на телефоне, и ключ сохранился сам (часть после # на сервер не уходит)
  const qr = qrcode(0, 'M')
  qr.addData(`${location.origin}/#vault-key=${device}`)
  qr.make()
  return (
    <div data-show>
      <p>
        Это ключ устройства. Без него секреты не открыть даже с пином, а если он
        потеряется на всех устройствах — секреты не восстановить. Сохрани его
        (менеджер паролей или бумага), а на телефон перенеси, отсканировав
        QR-код.
      </p>
      <div className='key'>
        <div
          className='qr'
          dangerouslySetInnerHTML={{
            __html: qr.createSvgTag({ cellSize: 4, margin: 3, scalable: true })
          }}
        />
        <div className='key-side'>
          <code>{device}</code>
          <div className='line'>
            <Button ref={copy} onPress={onCopy}>
              Скопировать ключ
            </Button>
            <Button className='link' onPress={onDone}>
              Готово
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
