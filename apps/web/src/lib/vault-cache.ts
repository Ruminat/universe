import {
  openContentCache,
  optionalCacheOperation,
  privateSession,
  PrivateAPIError,
  requestPrivate
} from './private-api'
import { type ContentStore, vaultCachePrefix } from './content-store'

export type VaultEnvelope = { rev: number; blob: string }

// Only persist the two wire fields. Never store a decrypted snapshot or session.
function envelope(value: unknown): VaultEnvelope | undefined {
  if (!value || typeof value !== 'object') return
  const { rev, blob } = value as VaultEnvelope
  if (!Number.isSafeInteger(rev) || rev < 0 || typeof blob !== 'string') return
  if ((rev === 0) !== (blob === '')) return
  return { rev, blob }
}

// Preserve the reader's handling of older formats, but only cache known ciphertext.
function encryptedEnvelope(value: unknown) {
  const doc = envelope(value)
  if (!doc?.rev) return
  try {
    const { v, dk, ct, salt, iv } = JSON.parse(doc.blob)
    if (
      (v === 1 || v === 2) &&
      [dk, ct, salt, iv].every((field) => typeof field === 'string' && field)
    )
      return doc
  } catch {}
  return
}

export async function pruneVaults(endpoints: string[], before: number) {
  const store = await openContentCache('vault')
  await store?.prune(
    new Set(endpoints.map((path) => vaultCachePrefix + path)),
    before,
    'vault'
  )
}

// Even when the database cannot commit an invalidation, refuse the previous
// copy until a new request successfully refreshes it in this session.
const blocked = new WeakMap<ContentStore, Map<string, { since: number }>>()

// Bind the operation to the originating session before starting the network request.
export function vaultCache(endpoint: string) {
  const key = vaultCachePrefix + endpoint
  const started = performance.timeOrigin + performance.now()
  const store = openContentCache('vault').catch(() => undefined)
  return {
    async read() {
      return optionalCacheOperation(
        store.then(async (db) => {
          if (!db || blocked.get(db)?.has(key)) return
          const [value] = await db.read([key])
          return blocked.get(db)?.has(key)
            ? undefined
            : encryptedEnvelope(value)
        })
      )
    },
    async update(value?: VaultEnvelope) {
      const doc = encryptedEnvelope(value)
      return optionalCacheOperation(
        store.then(async (db) => {
          if (!db) return
          const invalid =
            blocked.get(db) ?? new Map<string, { since: number }>()
          blocked.set(db, invalid)
          const previous = invalid.get(key)
          if (doc && previous && started <= previous.since) return false
          const pending = {
            since: doc
              ? (previous?.since ?? 0)
              : performance.timeOrigin + performance.now()
          }
          invalid.set(key, pending)
          try {
            const accepted = await db.updateVault(key, doc, started)
            if (invalid.get(key) === pending && (accepted || !previous))
              invalid.delete(key)
            return accepted
          } catch {
            pending.since = performance.timeOrigin + performance.now()
            // A smaller tombstone may still fit when saving ciphertext exceeded quota.
            if (doc) await db.updateVault(key, undefined, started)
            return undefined
          }
        })
      )
    }
  }
}

export async function readVault(
  endpoint: string,
  signal: AbortSignal,
  offline = false
): Promise<VaultEnvelope> {
  const session = await privateSession()
  async function checkSession() {
    if (session !== (await privateSession()))
      throw new Error('Сессия изменилась')
    signal.throwIfAborted()
  }
  const cache = vaultCache(endpoint)
  const cached = await cache.read()
  await checkSession()
  // A PIN change or deletion can occur after the list loaded, even before the first unlock.
  let response: Response
  try {
    response = await requestPrivate(
      cached ? endpoint + '?since=' + cached.rev : endpoint,
      { signal }
    )
  } catch (error) {
    // A network failure in an already verified session can use the last copy.
    // Never override a server response (especially 401/403) or a cancelled read.
    if (error instanceof PrivateAPIError && [403, 404].includes(error.status))
      await cache.update()
    if (offline && error instanceof TypeError) {
      const latest = await cache.read()
      await checkSession()
      if (latest) return latest
    }
    throw error
  }
  const result = await response.json()
  await checkSession()
  if (cached && result?.unchanged === true && result.rev === cached.rev) {
    const latest = await cache.read()
    await checkSession()
    if (!latest || latest.rev < cached.rev) throw new Error('Сейф изменился')
    return latest
  }
  const doc = envelope(result)
  const accepted = await cache.update(doc)
  await checkSession()
  if (accepted === false) {
    const latest = await cache.read()
    await checkSession()
    if (latest && doc && latest.rev >= doc.rev) return latest
    throw new Error('Сейф изменился')
  }
  if (!doc) throw new Error('Не удалось прочитать сейф')
  return doc
}
