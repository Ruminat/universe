import type * as V from '../../lib/vault'
import * as Tree from '../../lib/vault-tree'

export function buildNextSecretTree(
  current: V.Vault,
  editing: V.Secret | null,
  name: string,
  value: string,
  fields: V.Field[],
  groupId: string | null,
  phone: boolean
) {
  const next = structuredClone(current)
  let id = editing?.id ?? null
  const found = id ? Tree.find(next.items, id) : null
  if (found && !Tree.isGroup(found.node)) {
    Object.assign(found.node, { name, value, fields })
    if (!fields.length) delete found.node.fields
    if ((found.parent?.id ?? null) !== groupId)
      Tree.insert(
        next.items,
        groupId,
        Infinity,
        Tree.detach(next.items, found.node.id)!
      )
  } else {
    id = crypto.randomUUID()
    Tree.insert(next.items, groupId, Infinity, {
      id,
      name,
      value,
      ...(fields.length ? { fields } : {}),
      ...(phone ? { type: 'phone' as const } : {})
    })
  }
  return { next, id: id! }
}

export function stripVaultKeyLink(raw: string) {
  return raw.trim().replace(/^.*#vault-key=/, '')
}
