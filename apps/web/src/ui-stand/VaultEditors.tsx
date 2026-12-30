import { useState } from 'react'
import type { Node } from '../lib/vault'
import { GroupEditor } from '../widgets/secrets/GroupEditor'
import { List } from '../widgets/secrets/List'
import { SecretDialog } from '../widgets/secrets/SecretDialog'

const groups: Node[] = [
  {
    id: 'folder',
    name: 'Папка',
    items: [{ id: 'child', name: 'Вложенная папка', items: [] }]
  }
]

const secrets: Node[] = [
  {
    id: 'example',
    name: 'Пример',
    value: 'Значение',
    fields: [
      { id: 'first', name: 'Первое', value: 'А' },
      { id: 'second', name: 'Второе', value: 'Б', hidden: true }
    ]
  }
]

export function VaultEditors() {
  const [editor, setEditor] = useState<'groups' | 'secret' | null>(null)
  const [savedGroups, setSavedGroups] = useState<Node[]>()
  const [savedSecret, setSavedSecret] = useState('')
  const close = () => setEditor(null)

  return (
    <>
      <button type='button' onClick={() => setEditor('groups')}>
        Группы
      </button>
      <button type='button' onClick={() => setEditor('secret')}>
        Добавить
      </button>
      <output aria-label='Сохранённая группа'>{savedGroups?.[0]?.name}</output>
      <output aria-label='Сохранённый секрет'>{savedSecret}</output>
      <div className='vs'>
        <List
          items={secrets}
          folded={new Set()}
          onFold={() => {}}
          onAdd={() => {}}
          onEdit={() => {}}
          onDelete={() => {}}
          onCopy={(text) =>
            navigator.clipboard.writeText(text).then(
              () => true,
              () => false
            )
          }
        />
      </div>
      {editor === 'groups' && (
        <GroupEditor
          items={savedGroups ?? groups}
          notice=''
          lastError={() => ''}
          onSave={async (next) => {
            setSavedGroups(next)
            return { ok: true }
          }}
          onClose={close}
        />
      )}
      {editor === 'secret' && (
        <SecretDialog
          items={savedGroups ?? groups}
          secret={null}
          group={null}
          notice=''
          lastError={() => ''}
          onSave={async (name) => {
            setSavedSecret(name)
            close()
            return true
          }}
          onDirty={() => {}}
          onClose={close}
        />
      )}
    </>
  )
}
