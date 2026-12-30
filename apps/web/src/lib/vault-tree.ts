// Дерево секретов: группы (в них можно вкладывать группы) и секреты. Порядок задаёт пользователь.
import type { Group, Node, Secret } from './vault'

export const isGroup = (n: Node): n is Group => 'items' in n

export type Row = { node: Node; depth: number; parent: Group | null }

// Все узлы по порядку, как в развёрнутом дереве. skip(группа) — не заходить внутрь.
export function flatten(
  list: Node[],
  skip: (g: Group) => boolean = () => false,
  depth = 0,
  parent: Group | null = null,
  out: Row[] = []
): Row[] {
  for (const node of list) {
    out.push({ node, depth, parent })
    if (isGroup(node) && !skip(node))
      flatten(node.items, skip, depth + 1, node, out)
  }
  return out
}

export function find(
  list: Node[],
  id: string
): { node: Node; parent: Group | null; list: Node[]; index: number } | null {
  for (const r of flatten(list)) {
    if (r.node.id !== id) continue
    const l = r.parent ? r.parent.items : list
    return { node: r.node, parent: r.parent, list: l, index: l.indexOf(r.node) }
  }
  return null
}

export function detach(list: Node[], id: string): Node | null {
  const f = find(list, id)
  if (!f) return null
  f.list.splice(f.index, 1)
  return f.node
}

// parentId null — верхний уровень; index за концом — в конец
export function insert(
  list: Node[],
  parentId: string | null,
  index: number,
  node: Node
) {
  const parent = parentId ? find(list, parentId)?.node : null
  const target = parent && isGroup(parent) ? parent.items : list
  target.splice(Math.min(Math.max(index, 0), target.length), 0, node)
}

// Группы, в которых лежит узел, от верхней к ближайшей
export function ancestors(list: Node[], id: string): Group[] {
  for (const node of list) {
    if (node.id === id) return []
    if (isGroup(node)) {
      const a = ancestors(node.items, id)
      if (a.length || node.items.some((n) => n.id === id)) return [node, ...a]
    }
  }
  return []
}

export function contains(g: Group, id: string): boolean {
  return flatten(g.items).some((r) => r.node.id === id)
}

export const countSecrets = (list: Node[]) =>
  flatten(list).filter((r) => !isGroup(r.node)).length

export const groups = (list: Node[]) =>
  flatten(list).filter((r): r is Row & { node: Group } => isGroup(r.node))

export const secrets = (list: Node[]) =>
  flatten(list)
    .map((r) => r.node)
    .filter((n): n is Secret => !isGroup(n))

// Черновик редактора групп поверх свежей версии с другого устройства:
// структура и порядок — из черновика, секреты — из свежей версии (удалённые там пропадают),
// новое оттуда — в свою группу, если она есть, иначе наверх.
export function rebase(draft: Node[], fresh: Node[], base: Node[]): Node[] {
  const freshById = new Map(flatten(fresh).map((r) => [r.node.id, r.node]))
  const baseById = new Map(flatten(base).map((r) => [r.node.id, r.node]))
  const seen = new Set<string>()
  const walk = (list: Node[]): Node[] =>
    list.flatMap((n): Node[] => {
      const f = freshById.get(n.id)
      const b = baseById.get(n.id)
      if (!f && b) return isGroup(n) ? walk(n.items) : []
      seen.add(n.id)
      if (!isGroup(n)) return [f ? structuredClone(f) : n]
      const name = f && b && n.name === b.name ? f.name : n.name
      return [{ id: n.id, name, items: walk(n.items) }]
    })
  const out = walk(draft)
  const strip = (n: Node): Node => {
    seen.add(n.id)
    return isGroup(n)
      ? { ...n, items: n.items.filter((c) => !seen.has(c.id)).map(strip) }
      : structuredClone(n)
  }
  for (const r of flatten(fresh)) {
    if (seen.has(r.node.id)) continue
    // Группу могли удалить в черновике — тогда в ближайшую уцелевшую
    const parent = ancestors(fresh, r.node.id)
      .reverse()
      .find((g) => seen.has(g.id))
    insert(out, parent?.id ?? null, Infinity, strip(r.node))
  }
  return out
}
