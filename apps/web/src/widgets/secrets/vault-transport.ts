import { privateFetch } from '../../lib/private-api'
import * as V from '../../lib/vault'
import { vaultCache, type VaultEnvelope } from '../../lib/vault-cache'
import type { VaultAppearance } from '../../lib/vault-setup'

export type SaveVaultResult =
  | { status: 'saved'; rev: number; blob: string }
  | { status: 'conflict'; envelope: VaultEnvelope }
  | { status: 'network' }
  | { status: 'aborted' }
  | { status: 'http'; code: number }

export async function saveVaultRequest({
  endpoint,
  session,
  expectedRevision,
  next,
  settings,
  signal,
  appearance
}: {
  endpoint: string
  session: V.Session
  expectedRevision: number
  next: V.Vault
  settings: URLSearchParams | undefined
  signal: AbortSignal
  appearance: VaultAppearance | undefined
}): Promise<SaveVaultResult> {
  const sealed = await V.seal(session, next)
  const cache = vaultCache(endpoint)
  let r: Response
  try {
    r = await privateFetch(
      settings?.size ? endpoint + '?' + settings : endpoint,
      {
        signal,
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rev: expectedRevision,
          blob: sealed,
          appearance
        })
      }
    )
  } catch {
    if (signal.aborted) return { status: 'aborted' }
    return { status: 'network' }
  }
  if (r.status === 409) {
    const envelope = (await r.json()) as VaultEnvelope
    await cache.update(envelope)
    return { status: 'conflict', envelope }
  }
  if (!r.ok) {
    if (r.status === 403 || r.status === 404) await cache.update()
    return { status: 'http', code: r.status }
  }
  const savedRevision = ((await r.json()) as { rev: number }).rev
  await cache.update({ rev: savedRevision, blob: sealed })
  return { status: 'saved', rev: savedRevision, blob: sealed }
}
