import { privateFetch, requestPrivate } from './private-api'
import * as V from './vault'
import { readVault, vaultCache } from './vault-cache'
import { deviceKey } from './vault-device'

export type VaultAppearance = {
  name?: string
  icon?: string
  color?: string
}

export type Card = VaultAppearance & {
  id: string
  kind: 'markdown' | 'pin' | 'device'
  pageId?: string
  dk?: string
  separateKey?: boolean
  separatePin?: boolean
  migratedVault?: boolean
  rev?: number
}

export type CardPageScope = {
  pageId?: string
  isHome: boolean
  existingPageIds?: readonly string[]
}

export function cardsForPage(cards: readonly Card[], scope?: CardPageScope) {
  if (!scope) return [...cards]
  const known = scope.existingPageIds
    ? new Set(scope.existingPageIds)
    : undefined
  const pageExists =
    Boolean(scope.pageId) && (!known || known.has(scope.pageId!))
  return cards.filter((card) => {
    const bound = card.pageId?.trim() || ''
    if (bound && pageExists && bound === scope.pageId) return true
    if (!scope.isHome) return false
    if (!bound) return true
    return known !== undefined && !known.has(bound)
  })
}

export const cardEndpoint = (card: Card) =>
  '/api/v1/cards/' + card.kind + '/' + card.id

export class DeleteConflict extends Error {}

export async function savePrivateCardAppearance(
  endpoint: string,
  appearance: VaultAppearance,
  signal: AbortSignal
): Promise<VaultAppearance> {
  const response = await requestPrivate(endpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: appearance.name?.trim() ?? '',
      icon: appearance.icon?.trim() ?? '',
      color: appearance.color?.trim() ?? ''
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)])
  })
  return (await response.json()) as VaultAppearance
}

export async function deletePrivateCard(
  endpoint: string,
  rev: number,
  signal: AbortSignal
) {
  const cache = endpoint.startsWith('/api/v1/cards/markdown/')
    ? undefined
    : vaultCache(endpoint)
  const response = await privateFetch(endpoint, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rev }),
    signal
  })
  if (response.ok || [403, 404, 409].includes(response.status))
    await cache?.update()
  if (response.status === 409)
    throw new DeleteConflict(
      'Карточка изменилась. Обнови страницу и проверь её перед удалением.'
    )
  if (!response.ok) throw new Error('Не удалось удалить карточку.')
}

export function vaultDefaults(cards: Card[]) {
  const sharedKeys = cards.filter((card) => card.dk && !card.separateKey)
  return {
    dk: (sharedKeys.find((card) => !card.migratedVault) ?? sharedKeys[0])?.dk,
    pinSource: cards.find((c) => c.kind === 'pin' && !c.separatePin)
  }
}

export async function matchingKey(dk: string) {
  // При отсутствии отдельного слота deviceKey возвращает основной ключ,
  // который на втором устройстве может принадлежать другому сейфу.
  const key = deviceKey(dk)
  return key && (await V.fingerprint(key)) === dk ? key : null
}

export async function verifySharedPin(
  source: Card,
  pin: string,
  signal: AbortSignal
) {
  const { blob, rev } = await readVault(cardEndpoint(source), signal)
  const dk = V.blobDevice(blob)
  const key = await matchingKey(dk)
  signal.throwIfAborted()
  if (!key || dk !== source.dk)
    throw new Error('Ключ первого сейфа изменился. Обнови страницу.')
  // Не сохраняем пин, сессию и содержимое первого сейфа.
  await V.open(blob, pin, key)
  return rev
}
