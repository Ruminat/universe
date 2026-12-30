import type { RefObject } from 'react'
import {
  Button,
  Menu,
  MenuItem,
  MenuTrigger,
  Popover
} from 'react-aria-components'
import type { VaultAppearance } from '../../lib/vault-setup'
import { Icon, IconButton, PinBox } from './ui'
import type { VaultView } from './vault-views'

export default function SecretsHead({
  draft,
  appearance,
  view,
  deviceOnly,
  left,
  menuOpen,
  setMenuOpen,
  pin,
  setPin,
  pinLen,
  pinMsg,
  setPinMsg,
  pinBad,
  calmPin,
  pinMessageId,
  unlocking,
  pinInput,
  openBtn,
  addBtn,
  onEditAppearance,
  onShowKey,
  onRepin,
  onDelete,
  onUnlock,
  onPinFocus,
  onAdd,
  onOpenGroups,
  onLock
}: {
  draft: boolean
  appearance: VaultAppearance
  view: VaultView
  deviceOnly: boolean
  left: number
  menuOpen: boolean
  setMenuOpen: (open: boolean) => void
  pin: string
  setPin: (value: string) => void
  pinLen: number | null | undefined
  pinMsg: string
  setPinMsg: (value: string) => void
  pinBad: boolean
  calmPin: () => void
  pinMessageId: string
  unlocking: boolean
  pinInput: RefObject<HTMLInputElement | null>
  openBtn: RefObject<HTMLButtonElement | null>
  addBtn: RefObject<HTMLButtonElement | null>
  onEditAppearance: () => void
  onShowKey: () => void
  onRepin: () => void
  onDelete: () => void
  onUnlock: (value: string) => void
  onPinFocus: () => void
  onAdd: () => void
  onOpenGroups: () => void
  onLock: () => void
}) {
  return (
    <>
      {!draft && (
        <MenuTrigger isOpen={menuOpen} onOpenChange={setMenuOpen}>
          <IconButton
            className='vc-settings'
            icon='gear'
            label={`Настройки сейфа «${appearance.name || 'Секреты'}»`}
            tip='Настройки сейфа'
            placement='bottom'
          />
          <Popover className='vs-pop' placement='bottom end'>
            <Menu className='vs-menu' aria-label='Настройки'>
              <MenuItem onAction={onEditAppearance}>
                <Icon name='edit' />
                Название, иконка и цвет
              </MenuItem>
              {view === 'open' && (
                <MenuItem onAction={onShowKey}>
                  <Icon name='key' />
                  Ключ устройства
                </MenuItem>
              )}
              {view === 'open' && !deviceOnly && (
                <MenuItem onAction={onRepin}>
                  <Icon name='lock' />
                  Сменить пин
                </MenuItem>
              )}
              {(deviceOnly || view === 'open') && (
                <MenuItem className='danger' onAction={onDelete}>
                  <Icon name='del' />
                  Удалить сейф
                </MenuItem>
              )}
            </Menu>
            {view === 'open' && !deviceOnly && (
              <p className='menu-note'>
                Секреты скроются сами через {left} мин или после 5 мин без
                действий
              </p>
            )}
          </Popover>
        </MenuTrigger>
      )}
      {view === 'locked' && !deviceOnly && (
        <form
          className='vc-actions unlock'
          onSubmit={(e) => {
            e.preventDefault()
            onUnlock(pin)
          }}
        >
          <PinBox
            value={pin}
            onChange={(v) => {
              setPin(v)
              setPinMsg('')
              calmPin()
            }}
            {...(pinLen ? { len: pinLen } : {})}
            // Длина неизвестна — сейф из старой версии, пин мог быть с буквами
            digits={!!pinLen}
            inputMode={pinLen === null ? 'text' : 'numeric'}
            bad={pinBad}
            busy={unlocking}
            label='Пин'
            describedBy={pinMessageId}
            invalid={!!pinMsg}
            inputRef={pinInput}
            // Поле доступно и в свёрнутой карточке. Первое чтение даёт подсказку о длине пина.
            onFocus={onPinFocus}
          />
          <Button type='submit' ref={openBtn} isDisabled={unlocking}>
            Открыть
          </Button>
          <span className='sr-only' id={pinMessageId} aria-live='assertive'>
            {pinMsg}
          </span>
        </form>
      )}
      {view === 'open' && (
        <div className='vc-actions opened'>
          <Button ref={addBtn} className='add with-icon' onPress={onAdd}>
            <Icon name='plus' />
            Добавить
          </Button>
          <IconButton
            icon='groups'
            label='Группы'
            placement='bottom'
            onPress={onOpenGroups}
          />
          {!deviceOnly && (
            <IconButton
              icon='lock'
              label='Скрыть секреты'
              placement='bottom'
              onPress={onLock}
            />
          )}
        </div>
      )}
    </>
  )
}
