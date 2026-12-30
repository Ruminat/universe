// Редактор групп: черновик дерева, перетаскивание (react-aria), клавиатура, отмена шагов
import { useEffect, useRef, useState } from 'react'
import type { Group, Node } from '../../lib/vault'
import * as Tree from '../../lib/vault-tree'
import { useConfirm, useLatest } from './ui'
import {
  focusAfterRemove,
  insertGroup,
  moveNear,
  moveNode,
  removeGroup,
  renameGroup
} from './GroupDraft'
import { GroupTree } from './GroupTree'
import { GroupWindow } from './GroupWindow'

type Props = {
  // Текущая версия секретов: меняется после сохранения или конфликта
  items: Node[]
  // fresh — свежая версия, если секреты успели поменять на другом устройстве
  onSave: (items: Node[]) => Promise<{ ok: boolean; fresh?: Node[] }>
  onClose: () => void
  // Последний текст общей строки сообщений — показать, почему не сохранилось
  lastError: () => string
  // Предупреждение «через минуту скроется»
  notice: string
}

export function GroupEditor(p: Props) {
  const [draft, setDraft] = useState<Node[]>(() => structuredClone(p.items))
  const [base, setBase] = useState<Node[]>(() => structuredClone(p.items))
  const [undo, setUndo] = useState<string[]>([])
  const [folded, setFolded] = useState<Set<string>>(new Set())
  const [renaming, setRenaming] = useState<{
    id: string
    isNew: boolean
  } | null>(null)
  const [pickFor, setPickFor] = useState<string | null>(null)
  const [status, setStatus] = useState<{ text: string; undo?: boolean } | null>(
    null
  )
  const [saving, setSaving] = useState(false)
  const [focusId, setFocusId] = useState<{ id: string } | null>(null)
  const [confirm, confirmNode] = useConfirm()
  const statusTimer = useRef<number | undefined>(undefined)

  const dirty = JSON.stringify(draft) !== JSON.stringify(p.items)

  // undo — с кнопкой «Вернуть»: на телефоне нет Ctrl+Z
  function say(text: string, opts: { undo?: boolean; sticky?: boolean } = {}) {
    setStatus({ text, undo: opts.undo ?? false })
    clearTimeout(statusTimer.current)
    if (!opts.sticky)
      statusTimer.current = window.setTimeout(
        () => setStatus(null),
        opts.undo ? 8000 : 5000
      )
  }
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Новое внешнее предупреждение о блокировке заменяет локальный статус редактора.
    if (p.notice) say(p.notice, { sticky: true })
  }, [p.notice])
  useEffect(() => () => clearTimeout(statusTimer.current), [])

  // Каждое изменение — шаг для «Отменить». fn меняет копию черновика
  function change(fn: (d: Node[]) => void, focus: string | null, note = '') {
    const before = JSON.stringify(draft)
    const next = JSON.parse(before) as Node[]
    fn(next)
    if (JSON.stringify(next) === before) return draft
    setUndo((u) => [...u, before])
    setDraft(next)
    if (note) say(note, { undo: true })
    if (focus) setFocusId({ id: focus })
    return next
  }

  function back() {
    const previous = undo.at(-1)
    if (!previous) return
    setDraft(JSON.parse(previous) as Node[])
    setUndo(undo.slice(0, -1))
    setRenaming(null)
    say('Отменено')
  }

  const unfold = (id: string | null) =>
    id &&
    folded.has(id) &&
    setFolded((f) => new Set([...f].filter((x) => x !== id)))

  // Новая группа встаёт после последней группы своего уровня, сразу с полем для имени
  function newGroup(parentId: string | null) {
    const g: Group = {
      id: crypto.randomUUID(),
      name: 'Новая группа',
      items: []
    }
    change((d) => insertGroup(d, parentId, g), null)
    unfold(parentId)
    setRenaming({ id: g.id, isNew: true })
  }

  // Новая группа с пустым именем не остаётся в дереве.
  function finishRename(id: string, value: string) {
    const r = renaming
    if (!r || r.id !== id) return draft
    setRenaming(null)
    const v = value.trim()
    if (r.isNew && !v) {
      const previous = undo.at(-1)
      if (!previous) return draft
      const next = JSON.parse(previous) as Node[]
      setDraft(next)
      setUndo(undo.slice(0, -1))
      return next
    }
    const g = Tree.find(draft, id)?.node
    if (!g || !v || v === g.name) return draft
    if (r.isNew) {
      // Имя новой группы — часть того же шага, что и создание
      const next = structuredClone(draft)
      renameGroup(next, id, v)
      setDraft(next)
      return next
    }
    return change((d) => renameGroup(d, id, v), null)
  }

  // Удалить группу: её содержимое встаёт на её место
  function remove(id: string) {
    const f = Tree.find(draft, id)
    if (!f || !Tree.isGroup(f.node)) return
    const g = f.node
    const next = focusAfterRemove(draft, id)
    change(
      (d) => removeGroup(d, id),
      next,
      `Группа «${g.name}» удалена, содержимое осталось`
    )
  }

  function move(
    id: string,
    parentId: string | null,
    index: number | 'groups',
    note = ''
  ) {
    change((d) => moveNode(d, id, parentId, index), id, note)
    unfold(parentId)
  }

  function moveBeside(id: string, target: string, after: boolean) {
    change((d) => moveNear(d, id, target, after), id)
  }

  async function tryClose() {
    if (renaming) return
    if (
      dirty &&
      !(await confirm({
        title: 'Закрыть без сохранения?',
        text: 'Изменения в группах пропадут.',
        ok: 'Закрыть',
        danger: true
      }))
    )
      return
    p.onClose()
  }

  async function save(next = draft) {
    if (saving || JSON.stringify(next) === JSON.stringify(p.items)) return
    setSaving(true)
    try {
      const r = await p.onSave(structuredClone(next))
      if (r.ok) return p.onClose()
      if (!r.fresh) return say(p.lastError() || 'Не сохранилось')
      // Поменяли на другом устройстве: переносим правки на свежую версию, а не затираем её
      setDraft(Tree.rebase(next, r.fresh, base))
      setBase(structuredClone(r.fresh))
      setUndo([])
      say(
        'Пока ты редактировал, секреты поменяли на другом устройстве. Объединил — проверь и сохрани ещё раз',
        { sticky: true }
      )
    } finally {
      setSaving(false)
    }
  }

  // Системная «Назад» на Android закрывает окно через CloseWatcher — черновик не теряем
  const tryCloseRef = useLatest(tryClose)
  useEffect(() => {
    const CW = (
      window as unknown as {
        CloseWatcher?: new () => EventTarget & { destroy(): void }
      }
    ).CloseWatcher
    if (!CW) return
    let w: (EventTarget & { destroy(): void }) | null = null
    const watch = () => {
      w = new CW()
      w.addEventListener('cancel', (e) => {
        e.preventDefault()
        void tryCloseRef.current()
      })
      // Отменить закрытие не дали (не было нажатий) — наблюдаем заново и спрашиваем
      w.addEventListener('close', () => {
        watch()
        void tryCloseRef.current()
      })
    }
    watch()
    return () => w?.destroy()
  }, [tryCloseRef])

  return (
    <GroupWindow
      confirm={confirmNode}
      undo={undo}
      status={status}
      dirty={dirty}
      saving={saving}
      renaming={renaming}
      draft={draft}
      onBack={back}
      onClose={() => void tryClose()}
      onNewGroup={() => newGroup(null)}
      onFinishRename={finishRename}
      onSave={(next) => void save(next)}
    >
      <GroupTree
        draft={draft}
        folded={folded}
        onFolded={setFolded}
        renaming={renaming}
        pickFor={pickFor}
        onPickFor={setPickFor}
        onRenaming={setRenaming}
        focusId={focusId}
        onFinishRename={finishRename}
        onNewGroup={newGroup}
        onRemove={remove}
        onMove={move}
        onMoveNear={moveBeside}
        say={say}
      />
    </GroupWindow>
  )
}
