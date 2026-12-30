// Строка дерева в редакторе групп: имя, переименование, перенос и удаление
import { useEffect, useRef, type ReactNode } from 'react'
import {
  Button,
  Collection,
  Menu,
  MenuItem,
  MenuTrigger,
  Popover,
  TreeItem,
  TreeItemContent
} from 'react-aria-components'
import type { Node } from '../../lib/vault'
import * as Tree from '../../lib/vault-tree'
import { Icon, IconButton } from './ui'

type PickTarget = { id: string; name: string; depth: number; here: boolean }

function pickTargets(draft: Node[], id: string): PickTarget[] {
  const f = Tree.find(draft, id)
  if (!f) return []
  const self = f.node
  const out: PickTarget[] = [
    { id: '', name: 'Верхний уровень', depth: 0, here: !f.parent }
  ]
  for (const r of Tree.groups(draft)) {
    if (
      r.node.id === id ||
      (Tree.isGroup(self) && Tree.contains(self, r.node.id))
    )
      continue
    out.push({
      id: r.node.id,
      name: r.node.name,
      depth: r.depth + 1,
      here: f.parent?.id === r.node.id
    })
  }
  return out
}

export function GroupRow(p: {
  node: Node
  draft: Node[]
  renamingId: string | null
  pickFor: string | null
  onPickFor: (id: string | null) => void
  onStartRename: (id: string) => void
  onFinishRename: (id: string, value: string) => void
  onNewGroup: (parentId: string) => void
  onRemove: (id: string) => void
  onMove: (
    id: string,
    parentId: string | null,
    index: number | 'groups',
    note?: string
  ) => void
  renderChild: (n: Node) => ReactNode
}) {
  const n = p.node
  const isGrp = Tree.isGroup(n)
  const count = isGrp ? Tree.countSecrets(n.items) : 0
  const editing = p.renamingId === n.id
  return (
    <TreeItem
      id={n.id}
      textValue={n.name}
      aria-label={isGrp ? `Группа ${n.name}, секретов: ${count}` : n.name}
      className={`ge-row${isGrp ? ' is-grp' : ''}`}
    >
      <TreeItemContent>
        {({ level, hasChildItems }) => (
          <>
            <Button slot='drag' className='grip' aria-label='Перетащить'>
              <Icon name='grip' />
            </Button>
            <span className='ge-indent' style={{ width: (level - 1) * 20 }} />
            {hasChildItems ? (
              <Button slot='chevron' className='ge-chev'>
                <Icon name='chev' />
              </Button>
            ) : (
              <span className='ge-chev' />
            )}
            <span className={`ge-ic ${isGrp ? 'k-grp' : 'k-key'}`}>
              <Icon name={isGrp ? 'folder' : 'key'} />
            </span>
            {editing ? (
              <RenameInput
                value={n.name}
                onDone={(v) => p.onFinishRename(n.id, v)}
              />
            ) : (
              <span
                className='ge-name'
                onDoubleClick={() => isGrp && p.onStartRename(n.id)}
              >
                {n.name}
              </span>
            )}
            {isGrp && <span className='ge-count'>{count}</span>}
            <span className='ge-acts'>
              {isGrp && (
                <>
                  <IconButton
                    icon='sub'
                    label='Новая группа внутри'
                    placement='left'
                    excludeFromTabOrder
                    onPress={() => p.onNewGroup(n.id)}
                  />
                  <IconButton
                    icon='edit'
                    label='Переименовать'
                    placement='left'
                    excludeFromTabOrder
                    onPress={() => p.onStartRename(n.id)}
                  />
                </>
              )}
              <MenuTrigger
                isOpen={p.pickFor === n.id}
                onOpenChange={(o) => p.onPickFor(o ? n.id : null)}
              >
                <IconButton
                  icon='move'
                  label='Переместить в…'
                  placement='left'
                  excludeFromTabOrder
                />
                <Popover className='vs-pop' placement='bottom end'>
                  <p className='menu-note top'>Куда переместить «{n.name}»</p>
                  <Menu
                    className='vs-menu'
                    aria-label={`Куда переместить «${n.name}»`}
                    disabledKeys={pickTargets(p.draft, n.id)
                      .filter((t) => t.here)
                      .map((t) => t.id || '__root')}
                    onAction={(k) => {
                      const t = String(k) === '__root' ? null : String(k)
                      const name = t
                        ? (Tree.find(p.draft, t)?.node.name ?? '')
                        : 'Верхний уровень'
                      p.onMove(n.id, t, 'groups', `«${n.name}» → ${name}`)
                    }}
                  >
                    {pickTargets(p.draft, n.id).map((t) => (
                      <MenuItem
                        key={t.id || '__root'}
                        id={t.id || '__root'}
                        textValue={t.name}
                        style={{ paddingLeft: 10 + t.depth * 14 }}
                      >
                        <Icon name={t.id ? 'folder' : 'chev'} />
                        <span>{t.name}</span>
                        {t.here && <span className='menu-mark'>здесь</span>}
                      </MenuItem>
                    ))}
                  </Menu>
                </Popover>
              </MenuTrigger>
              {isGrp && (
                <IconButton
                  icon='del'
                  label='Удалить группу, содержимое останется'
                  placement='left'
                  danger
                  excludeFromTabOrder
                  onPress={() => p.onRemove(n.id)}
                />
              )}
            </span>
          </>
        )}
      </TreeItemContent>
      {isGrp && <Collection items={n.items}>{p.renderChild}</Collection>}
    </TreeItem>
  )
}

function RenameInput({
  value,
  onDone
}: {
  value: string
  onDone: (v: string) => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  return (
    <input
      ref={ref}
      className='ge-input'
      defaultValue={value}
      maxLength={80}
      aria-label='Название группы'
      // Нажатия по полю не выбирают строку дерева.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => onDone(e.currentTarget.value)}
    />
  )
}
