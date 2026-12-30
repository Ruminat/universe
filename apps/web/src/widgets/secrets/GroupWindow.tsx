// Окно редактора групп: заголовок, подсказки, горячие клавиши и кнопки сохранения
import type { ReactNode } from 'react'
import {
  Button,
  Dialog,
  Heading,
  Modal,
  ModalOverlay
} from 'react-aria-components'
import type { Node } from '../../lib/vault'
import {
  Icon,
  IconButton,
  isEditable,
  isSaveShortcut,
  saveShortcut
} from './ui'

export function GroupWindow(p: {
  children: ReactNode
  confirm: ReactNode
  undo: string[]
  status: { text: string; undo?: boolean } | null
  dirty: boolean
  saving: boolean
  renaming: { id: string; isNew: boolean } | null
  draft: Node[]
  onBack: () => void
  onClose: () => void
  onNewGroup: () => void
  onFinishRename: (id: string, value: string) => Node[]
  onSave: (next: Node[]) => void
}) {
  return (
    <ModalOverlay
      className='vs-overlay'
      isOpen
      isDismissable
      onOpenChange={(open) => !open && p.onClose()}
    >
      <Modal className='vs ge'>
        <Dialog className='ge-dlg' aria-labelledby='ge-title'>
          {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Ctrl+Z обрабатывает всплывшие события редактора; фокус остаётся на его кнопках и полях. */}
          <div
            className='ge-in'
            onKeyDownCapture={(e) => {
              if (!isSaveShortcut(e.nativeEvent)) return
              e.preventDefault()
              e.stopPropagation()
              if (e.repeat || p.saving) return
              const next =
                p.renaming && e.target instanceof HTMLInputElement
                  ? p.onFinishRename(p.renaming.id, e.target.value)
                  : p.draft
              p.onSave(next)
            }}
            onKeyDown={(e) => {
              if (
                (e.ctrlKey || e.metaKey) &&
                !e.shiftKey &&
                e.key.toLowerCase() === 'z' &&
                !isEditable(e.target)
              ) {
                e.preventDefault()
                p.onBack()
              }
            }}
          >
            <header className='ge-head'>
              <Heading id='ge-title' slot='title'>
                Группы
              </Heading>
              <span className='sp' />
              <IconButton
                icon='undo'
                label='Отменить последнее'
                tip='Отменить (Ctrl+Z)'
                placement='bottom'
                isDisabled={!p.undo.length}
                onPress={p.onBack}
              />
              <IconButton
                icon='close'
                label='Закрыть'
                placement='bottom'
                onPress={p.onClose}
              />
            </header>
            <div className='ge-bar'>
              <Button className='with-icon' onPress={p.onNewGroup}>
                <Icon name='plus' />
                Новая группа
              </Button>
              <p className='ge-hint for-mouse'>
                Перетаскивай строки. Отпусти на группе — положишь внутрь; у края
                группы сдвинь влево или вправо — поменяешь вложенность.
              </p>
              <p className='ge-hint for-touch'>
                Удерживай строку и перетаскивай или нажми стрелку справа, чтобы
                выбрать группу.
              </p>
            </div>
            {p.children}
            <p className='ge-keys'>
              <kbd>↑</kbd>
              <kbd>↓</kbd> выбор · <kbd>Alt</kbd>+<kbd>↑</kbd>
              <kbd>↓</kbd> двигать · <kbd>Alt</kbd>+<kbd>→</kbd> в группу выше ·{' '}
              <kbd>Alt</kbd>+<kbd>←</kbd> наружу · <kbd>F2</kbd> переименовать ·{' '}
              <kbd>Del</kbd> удалить группу · <kbd>M</kbd> переместить
              {' · '}
              <kbd>{saveShortcut}</kbd> сохранить
            </p>
            <footer className='ge-foot'>
              <span className='ge-status' aria-live='polite'>
                {p.status?.text}
                {p.status?.undo && (
                  <>
                    {' '}
                    <Button className='link' onPress={p.onBack}>
                      Вернуть
                    </Button>
                  </>
                )}
              </span>
              <span className='sp' />
              <Button className='link' onPress={p.onClose}>
                Отмена
              </Button>
              <Button
                isDisabled={!p.dirty || p.saving}
                onPress={() => p.onSave(p.draft)}
              >
                Сохранить
              </Button>
            </footer>
          </div>
        </Dialog>
        {p.confirm}
      </Modal>
    </ModalOverlay>
  )
}
