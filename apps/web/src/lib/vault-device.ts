import { accountStorageKey, mayMigrateLegacyStorage } from './private-api'
import { fingerprint } from './vault'

const DEVICE_KEY = 'universe:vault-device'
export const isDeviceKey = (key: string) => /^[A-Za-z0-9_-]{43}$/.test(key)

type Stored = { ok: true; value: string | null } | { ok: false }

function readStored(key: string): Stored {
  try {
    return { ok: true, value: localStorage.getItem(key) }
  } catch {
    return { ok: false }
  }
}

export function deviceKey(dk?: string): string | null {
  const scope = accountStorageKey(DEVICE_KEY)
  if (!scope) return null
  try {
    const key =
      (dk && localStorage.getItem(scope + '.' + dk)) ||
      localStorage.getItem(scope)
    return key && isDeviceKey(key) ? key : null
  } catch {
    return null
  }
}

// Две вкладки могут прочитать пустой слот и записать разные ключи. Замок
// сериализует запись: уже занятый слот не затирается, второй ключ лежит отдельно.
export async function setDeviceKey(key: string, dk: string) {
  const scope = accountStorageKey(DEVICE_KEY)
  if (!scope || !isDeviceKey(key)) return
  const place = () => {
    const current = readStored(scope)
    if (!current.ok) throw new Error('Не удалось прочитать ключ устройства')
    const slot =
      current.value && isDeviceKey(current.value) && current.value !== key
        ? scope + '.' + dk
        : scope
    localStorage.setItem(slot, key)
  }
  const locks = globalThis.navigator?.locks
  if (!locks) {
    place()
    return
  }
  await locks.request(scope, place)
}

export async function migrateLegacyDeviceKey(dk: string) {
  try {
    const scope = accountStorageKey(DEVICE_KEY)
    if (!dk || !scope || scope === DEVICE_KEY || !mayMigrateLegacyStorage())
      return
    const legacy = readStored(DEVICE_KEY)
    if (!legacy.ok || !legacy.value || !isDeviceKey(legacy.value)) return
    if (
      (await fingerprint(legacy.value)) === dk &&
      accountStorageKey(DEVICE_KEY) === scope
    ) {
      await setDeviceKey(legacy.value, dk)
      const still = readStored(DEVICE_KEY)
      if (still.ok && still.value === legacy.value)
        localStorage.removeItem(DEVICE_KEY)
    }
  } catch {
    // Заблокированное хранилище не должно срывать загрузку остальных карточек.
  }
}
