import { deleteDB, openDB, type DBSchema } from 'idb'

export const vaultCachePrefix = 'universe-vault'
const CONTENT_DATABASE_PREFIX = 'universe-cards.'
const LEGACY_CONTENT_CACHE = 'universe-content-v1'

// The standalone login page uses the same directory after the session has expired.
const DIRECTORY = 'universe-card-cache-directory'
interface ContentDirectory extends DBSchema {
  sessions: { key: string; value: true }
}

async function openDirectory() {
  return openDB<ContentDirectory>(DIRECTORY, 1, {
    upgrade(db) {
      db.createObjectStore('sessions')
    }
  })
}

interface ContentDatabase extends DBSchema {
  records: {
    key: string
    value: { body: unknown; writtenAt: number }
    indexes: { writtenAt: number }
  }
}

export interface ContentStore {
  read(keys: string[]): Promise<unknown[]>
  put(bodies: Map<string, unknown>): Promise<void>
  remove(key: string): Promise<void>
  updateVault(
    key: string,
    body: { rev: number; blob: string } | undefined,
    started: number
  ): Promise<boolean>
  prune(keep: Set<string>, before: number, scope?: 'vault'): Promise<void>
  close(): void
}

export async function openContentStore(
  context: string,
  active: () => boolean
): Promise<ContentStore | undefined> {
  if (!active()) return undefined
  const name = CONTENT_DATABASE_PREFIX + context
  // Register before opening so an expired session can be cleaned without databases().
  const directory = await openDirectory()
  try {
    if (!active()) return undefined
    await directory.put('sessions', true, name)
  } finally {
    directory.close()
  }
  if (!active()) return undefined
  const db = await openDB<ContentDatabase>(name, 1, {
    upgrade(database) {
      database
        .createObjectStore('records')
        .createIndex('writtenAt', 'writtenAt')
    },
    blocking() {
      db.close()
    }
  })
  if (!active()) {
    db.close()
    return undefined
  }
  // Existing installations can copy matching versions from the previous format.
  const legacyName = LEGACY_CONTENT_CACHE + '.' + context
  const previousCache = (async () =>
    (await caches.has(legacyName)) && active()
      ? caches.open(legacyName)
      : undefined)().catch(() => undefined)
  async function put(bodies: Map<string, unknown>) {
    if (!active() || !bodies.size) return
    const tx = db.transaction('records', 'readwrite')
    const writtenAt = performance.timeOrigin + performance.now()
    await Promise.all([
      tx.done,
      ...Array.from(bodies, ([key, body]) =>
        tx.store.put({ body, writtenAt }, key)
      )
    ])
  }
  return {
    close: () => db.close(),
    put,
    async remove(key) {
      if (active()) await db.delete('records', key)
    },
    async read(keys) {
      const tx = db.transaction('records')
      const [records] = await Promise.all([
        Promise.all(keys.map(async (key) => tx.store.get(key))),
        tx.done
      ])
      if (
        records.every(Boolean) ||
        keys.every((key) => key.startsWith(vaultCachePrefix))
      )
        return records.map((record) => record?.body)
      const previous = await previousCache
      if (!previous) return records.map((record) => record?.body)
      const migrated = new Map<string, unknown>()
      const bodies = await Promise.all(
        keys.map(async (key, i) => {
          if (records[i]) return records[i].body
          try {
            const hit = await previous.match(key)
            if (hit) {
              const body: unknown = await hit.json()
              migrated.set(key, body)
              return body
            }
          } catch {}
          return undefined
        })
      )
      try {
        await put(migrated)
      } catch {
        // A full database can still serve the matching previous copy.
        return bodies
      }
      await Promise.allSettled(
        Array.from(migrated.keys(), (key) => previous.delete(key))
      )
      return bodies
    },
    async updateVault(key, body, started) {
      if (!active()) return false
      const tx = db.transaction('records', 'readwrite')
      const [, accepted] = await Promise.all([
        tx.done,
        (async () => {
          const row = await tx.store.get(key)
          if (!active()) return false
          if (body) {
            // A deletion invalidates every request already in flight. For live
            // rows the server revision, not request order, determines freshness.
            if (!row?.body && row && started <= row.writtenAt) return false
            const rev = (row?.body as { rev?: number } | undefined)?.rev
            if (typeof rev === 'number' && rev > body.rev) return false
            const list = await tx.store.get(vaultCachePrefix)
            if (
              list &&
              started < list.writtenAt &&
              list.body instanceof Set &&
              !list.body.has(key)
            )
              return false
          }
          const writtenAt = body
            ? Math.max(started, row?.writtenAt ?? 0)
            : performance.timeOrigin + performance.now()
          await tx.store.put({ body, writtenAt }, key)
          return true
        })()
      ])
      return accepted
    },
    async prune(keep, before, scope) {
      if (!active()) return
      if (scope === 'vault') {
        // Remember the inventory even for vaults whose first GET is pending.
        const tx = db.transaction('records', 'readwrite')
        await Promise.all([
          tx.done,
          (async () => {
            const list = await tx.store.get(vaultCachePrefix)
            if (list && list.writtenAt >= before) return
            await tx.store.put(
              { body: keep, writtenAt: before },
              vaultCachePrefix
            )
            const keys = await tx.store.getAllKeys(
              IDBKeyRange.bound(
                vaultCachePrefix + '/',
                vaultCachePrefix + '/\uffff'
              )
            )
            for (const key of keys) {
              if (keep.has(key)) continue
              const row = await tx.store.get(key)
              if (row && row.writtenAt < before) await tx.store.delete(key)
            }
          })()
        ])
        return
      }
      const inventory = db.transaction('records')
      const [keys] = await Promise.all([
        inventory.store
          .index('writtenAt')
          .getAllKeys(IDBKeyRange.upperBound(before, true)),
        inventory.done
      ])
      const obsoleteKeys = keys.filter(
        (key) => !key.startsWith(vaultCachePrefix) && !keep.has(key)
      )
      for (let i = 0; i < obsoleteKeys.length && active(); i += 50) {
        const tx = db.transaction('records', 'readwrite')
        await Promise.all([
          tx.done,
          ...obsoleteKeys.slice(i, i + 50).map(async (key) => {
            const row = await tx.store.get(key)
            if (row && row.writtenAt < before) await tx.store.delete(key)
          })
        ])
      }
      const legacy = await previousCache
      if (legacy) {
        const obsolete = (await legacy.keys()).filter(
          (key) =>
            !keep.has(key.url) &&
            Number(key.headers.get('X-Universe-Cached-At')) < before
        )
        await Promise.all(obsolete.map((key) => legacy.delete(key)))
      }
    }
  }
}

export async function clearOtherContentStores(
  current: () => boolean,
  keep?: string
) {
  async function clearDatabases() {
    const names = new Set<string>()
    try {
      const directory = await openDirectory()
      try {
        const tx = directory.transaction('sessions')
        const [registered] = await Promise.all([tx.store.getAllKeys(), tx.done])
        for (const name of registered)
          if (name.startsWith(CONTENT_DATABASE_PREFIX)) names.add(name)
      } finally {
        directory.close()
      }
    } catch {}
    try {
      for (const { name } of await indexedDB.databases())
        if (name?.startsWith(CONTENT_DATABASE_PREFIX)) names.add(name)
    } catch {}
    if (!current()) return
    if (keep) names.delete(CONTENT_DATABASE_PREFIX + keep)
    await Promise.all(Array.from(names, deleteRegisteredDatabase))
  }
  async function clearLegacyCaches() {
    const names = await caches.keys()
    if (!current()) return
    await Promise.all(
      names
        .filter(
          (name) =>
            (name === LEGACY_CONTENT_CACHE ||
              name.startsWith(LEGACY_CONTENT_CACHE + '.')) &&
            name !== LEGACY_CONTENT_CACHE + '.' + keep
        )
        .map((name) => caches.delete(name))
    )
  }
  await Promise.allSettled([
    clearDatabases(),
    navigator.locks
      ? navigator.locks.request(LEGACY_CONTENT_CACHE, clearLegacyCaches)
      : clearLegacyCaches()
  ])
}

async function deleteRegisteredDatabase(name: string) {
  await deleteDB(name)
  const directory = await openDirectory()
  try {
    await directory.delete('sessions', name)
  } finally {
    directory.close()
  }
}

export async function clearSessionContentStore(context: string) {
  const removeDatabase = async () =>
    deleteRegisteredDatabase(CONTENT_DATABASE_PREFIX + context)
  const removeLegacy = async () => {
    if (typeof caches !== 'undefined')
      await Promise.all([
        caches.delete(LEGACY_CONTENT_CACHE + '.' + context),
        caches.delete(LEGACY_CONTENT_CACHE)
      ])
  }
  await Promise.all([removeDatabase(), removeLegacy()])
}
