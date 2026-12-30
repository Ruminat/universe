// Дерево редактора групп: раскрытие, перетаскивание (react-aria) и клавиатура
import {
  useEffect,
  useMemo,
  useRef,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type SetStateAction
} from 'react'
import {
  DropIndicator,
  Tree as AriaTree,
  useDragAndDrop,
  type Key
} from 'react-aria-components'
import type { Node } from '../../lib/vault'
import * as Tree from '../../lib/vault-tree'
import { isComposingKey, isEditable, isSearchShortcut } from './ui'
import { GroupRow } from './GroupRow'

const DRAG_TYPE = 'application/x-universe-node'

export function GroupTree(p: {
  draft: Node[]
  folded: Set<string>
  onFolded: Dispatch<SetStateAction<Set<string>>>
  renaming: { id: string; isNew: boolean } | null
  pickFor: string | null
  onPickFor: (id: string | null) => void
  onRenaming: (next: { id: string; isNew: boolean } | null) => void
  focusId: { id: string } | null
  onFinishRename: (id: string, value: string) => void
  onNewGroup: (parentId: string | null) => void
  onRemove: (id: string) => void
  onMove: (
    id: string,
    parentId: string | null,
    index: number | 'groups',
    note?: string
  ) => void
  onMoveNear: (id: string, target: string, after: boolean) => void
  say: (text: string) => void
}) {
  const treeRef = useRef<HTMLDivElement>(null)
  const dragged = useRef<Set<string>>(new Set())

  // После изменения — фокус на строку, которую двигали (react-aria сам подхватывает фокус строки)
  useEffect(() => {
    if (!p.focusId) return
    const row = treeRef.current?.querySelector<HTMLElement>(
      `[data-key="${CSS.escape(p.focusId.id)}"]`
    )
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
  }, [p.focusId])

  const expanded = useMemo(
    () =>
      new Set(
        Tree.groups(p.draft)
          .map((r) => r.node.id)
          .filter((id) => !p.folded.has(id))
      ),
    [p.draft, p.folded]
  )
  const setExpanded = (keys: Set<Key>) =>
    p.onFolded(
      new Set(
        Tree.groups(p.draft)
          .map((r) => r.node.id)
          .filter((id) => !keys.has(id))
      )
    )

  // Нельзя положить группу в саму себя или в свою подгруппу
  const insideDragged = (target: string) => {
    for (const id of dragged.current) {
      const n = Tree.find(p.draft, id)?.node
      if (id === target || (n && Tree.isGroup(n) && Tree.contains(n, target)))
        return true
    }
    return false
  }

  const { dragAndDropHooks } = useDragAndDrop<Node>({
    isDisabled: !!p.renaming,
    getItems: (keys) =>
      [...keys].map((k) => ({
        [DRAG_TYPE]: String(k),
        'text/plain': Tree.find(p.draft, String(k))?.node.name ?? ''
      })),
    onDragStart: (e) => (dragged.current = new Set([...e.keys].map(String))),
    onDragEnd: () => dragged.current.clear(),
    acceptedDragTypes: [DRAG_TYPE],
    getDropOperation: (target) => {
      if (target.type === 'root') return 'cancel'
      const key = String(target.key)
      if (insideDragged(key)) return 'cancel'
      if (target.dropPosition === 'on') {
        const n = Tree.find(p.draft, key)?.node
        return n && Tree.isGroup(n) ? 'move' : 'cancel'
      }
      return 'move'
    },
    onMove: (e) => {
      const id = String([...e.keys][0])
      const key = String(e.target.key)
      if (e.target.dropPosition === 'on') {
        const g = Tree.find(p.draft, key)?.node
        const name = Tree.find(p.draft, id)?.node.name ?? ''
        return p.onMove(id, key, 'groups', g ? `«${name}» → ${g.name}` : '')
      }
      p.onMoveNear(id, key, e.target.dropPosition === 'after')
    },
    renderDropIndicator: (target) => (
      <DropIndicator target={target} className='ge-drop' />
    ),
    renderDragPreview: (items) => (
      <div className='ge-ghost'>{items[0]?.['text/plain']}</div>
    )
  })

  // Клавиатура в дереве: стрелки, раскрытие и поиск по буквам — react-aria, остальное здесь
  function onKey(e: ReactKeyboardEvent) {
    if (isEditable(e.target)) {
      // React Aria обрабатывает стрелки в фазе захвата внутри дерева.
      if (e.key !== 'Tab') e.stopPropagation()
      if (
        !isComposingKey(e.nativeEvent) &&
        (e.key === 'Escape' || isSearchShortcut(e.nativeEvent))
      )
        e.preventDefault()
      return
    }
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-key]')
    if (!row || p.renaming) return
    const id = row.dataset.key!
    const f = Tree.find(p.draft, id)
    if (!f) return
    const isGrp = Tree.isGroup(f.node)
    let handled = true
    if (e.altKey) {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const d = e.key === 'ArrowUp' ? -1 : 1
        const j = f.index + d
        if (j >= 0 && j < f.list.length) p.onMove(id, f.parent?.id ?? null, j)
        // С края группы — наружу, перед ней или после неё
        else if (f.parent) {
          const pp = Tree.find(p.draft, f.parent.id)!
          p.onMove(id, pp.parent?.id ?? null, d < 0 ? pp.index : pp.index + 1)
        }
      } else if (e.key === 'ArrowRight') {
        const prev = f.list[f.index - 1]
        if (prev && Tree.isGroup(prev))
          p.onMove(id, prev.id, Infinity, `«${f.node.name}» → ${prev.name}`)
        else p.say('Чтобы вложить, над строкой должна быть группа')
      } else if (e.key === 'ArrowLeft') {
        if (!f.parent) p.say('Уже на верхнем уровне')
        else {
          const pp = Tree.find(p.draft, f.parent.id)!
          p.onMove(id, pp.parent?.id ?? null, pp.index + 1)
        }
      } else handled = false
    } else if (e.key === 'F2' || (e.key === 'Enter' && isGrp)) {
      if (isGrp) p.onRenaming({ id, isNew: false })
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (isGrp) p.onRemove(id)
    } else if (
      ['m', 'M', 'ь', 'Ь'].includes(e.key) &&
      !e.ctrlKey &&
      !e.metaKey
    ) {
      p.onPickFor(id)
    } else handled = false
    if (handled) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  const renderNode = (n: Node) => (
    <GroupRow
      node={n}
      draft={p.draft}
      renamingId={p.renaming?.id ?? null}
      pickFor={p.pickFor}
      onPickFor={p.onPickFor}
      onStartRename={(id) => p.onRenaming({ id, isNew: false })}
      onFinishRename={p.onFinishRename}
      onNewGroup={p.onNewGroup}
      onRemove={p.onRemove}
      onMove={p.onMove}
      renderChild={renderNode}
    />
  )

  return (
    <div className='ge-scroll' onKeyDownCapture={onKey}>
      <AriaTree
        ref={treeRef}
        className='ge-tree'
        aria-label='Группы и секреты'
        items={p.draft}
        expandedKeys={expanded}
        onExpandedChange={setExpanded}
        dragAndDropHooks={dragAndDropHooks}
        dependencies={[p.renaming, p.pickFor, p.folded]}
        autoFocus='first'
        renderEmptyState={() => (
          <p className='muted ge-empty'>
            Пока ничего нет. Создай группу, а секреты добавляй кнопкой
            «Добавить».
          </p>
        )}
      >
        {renderNode}
      </AriaTree>
    </div>
  )
}
