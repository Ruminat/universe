import { describe, expect, it } from 'vitest'
import { ancestors, detach, flatten, insert, rebase } from './vault-tree'
import type { Node } from './vault'

describe('дерево секретов', () => {
  it('перемещает вложенный секрет без потери остальных узлов', () => {
    const tree: Node[] = [
      {
        id: 'group',
        name: 'Группа',
        items: [{ id: 'secret', name: 'Секрет', value: 'test' }]
      }
    ]
    expect(ancestors(tree, 'secret').map((group) => group.id)).toEqual([
      'group'
    ])
    const moved = detach(tree, 'secret')
    if (!moved) throw new Error('Секрет не найден')
    insert(tree, null, Infinity, moved)
    expect(flatten(tree).map((row) => [row.node.id, row.depth])).toEqual([
      ['group', 0],
      ['secret', 0]
    ])
    expect(detach(tree, 'missing')).toBeNull()
  })

  it('сохраняет локальную структуру, подхватывая изменения секретов с другого устройства', () => {
    const base: Node[] = [
      {
        id: 'group',
        name: 'Группа',
        items: [
          { id: 'a', name: 'A', value: 'old' },
          { id: 'b', name: 'B', value: 'deleted' }
        ]
      }
    ]
    const draft: Node[] = [
      { id: 'a', name: 'A', value: 'old' },
      {
        id: 'group',
        name: 'Переименовано',
        items: [{ id: 'b', name: 'B', value: 'deleted' }]
      }
    ]
    const fresh: Node[] = [
      {
        id: 'group',
        name: 'Группа',
        items: [
          { id: 'a', name: 'A', value: 'updated' },
          { id: 'c', name: 'C', value: 'new' }
        ]
      }
    ]
    expect(rebase(draft, fresh, base)).toEqual([
      { id: 'a', name: 'A', value: 'updated' },
      {
        id: 'group',
        name: 'Переименовано',
        items: [{ id: 'c', name: 'C', value: 'new' }]
      }
    ])
  })
})
