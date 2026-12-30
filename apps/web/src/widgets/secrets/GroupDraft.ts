// Правки черновика дерева групп: новая группа, удаление, перенос и имя
import type { Group, Node } from '../../lib/vault'
import * as Tree from '../../lib/vault-tree'

function levelOf(list: Node[], parentId: string | null) {
  return parentId ? (Tree.find(list, parentId)!.node as Group).items : list
}

// Новая группа встаёт после последней группы своего уровня
export function insertGroup(
  list: Node[],
  parentId: string | null,
  group: Group
) {
  const level = levelOf(list, parentId)
  let i = 0
  level.forEach((x, j) => Tree.isGroup(x) && (i = j + 1))
  level.splice(i, 0, group)
}

// Куда поставить фокус после удаления группы: содержимое, сосед или родитель
export function focusAfterRemove(list: Node[], id: string) {
  const f = Tree.find(list, id)
  if (!f || !Tree.isGroup(f.node)) return null
  return (
    f.node.items[0]?.id ??
    f.list[f.index + 1]?.id ??
    f.list[f.index - 1]?.id ??
    f.parent?.id ??
    null
  )
}

// Удалить группу: её содержимое встаёт на её место
export function removeGroup(list: Node[], id: string) {
  const ff = Tree.find(list, id)!
  ff.list.splice(ff.index, 1, ...(ff.node as Group).items)
}

export function renameGroup(list: Node[], id: string, name: string) {
  ;(Tree.find(list, id)!.node as Group).name = name
}

// index 'groups' — группа встаёт после последней группы уровня, секрет — в конец
export function moveNode(
  list: Node[],
  id: string,
  parentId: string | null,
  index: number | 'groups'
) {
  const node = Tree.detach(list, id)
  if (!node) return
  let i = index
  if (i === 'groups') {
    const level = levelOf(list, parentId)
    i = Tree.isGroup(node)
      ? level.reduce((k, x, j) => (Tree.isGroup(x) ? j + 1 : k), 0)
      : Infinity
  }
  Tree.insert(list, parentId, i, node)
}

// Перед или после строки target (место считается уже без перетаскиваемой строки)
export function moveNear(
  list: Node[],
  id: string,
  target: string,
  after: boolean
) {
  const node = Tree.detach(list, id)
  const t = node && Tree.find(list, target)
  if (!node || !t) return
  t.list.splice(t.index + (after ? 1 : 0), 0, node)
}
