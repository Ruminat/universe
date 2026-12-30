import { PrivateAPIError, requestPrivate } from './private-api'

type Preference = { languageId: string | null; revision: number }
export type PhrasebookPreferenceCache = {
  preference?: Preference
  preferenceReadAt?: number
}
export type LanguageSelection = {
  id: string | null
  ready: boolean
  saving?: boolean
  error: string
}
const resource = '/api/v1/preferences/phrasebook-language'

export function languageSelection(
  signal: AbortSignal,
  publish: (s: LanguageSelection) => void,
  confirmBook: (signal: AbortSignal, requireFresh: boolean) => Promise<void>,
  cache?: PhrasebookPreferenceCache
) {
  let saved = cache?.preference
  let desired: { id: string } | undefined
  let pending: { intent: { id: string }; body: string; key: string } | undefined
  let busy = false
  let needsRead = !saved
  let checkingBook = false
  let error = ''
  let awaitingReadback = false
  const emit = () => {
    if (!signal.aborted)
      publish({
        id: desired?.id ?? saved?.languageId ?? null,
        ready: !!saved,
        ...((pending || desired) && !error ? { saving: true } : {}),
        error
      })
  }
  const deadline = () => AbortSignal.any([signal, AbortSignal.timeout(10000)])
  function remember(value: Preference) {
    signal.throwIfAborted()
    saved = value
    if (cache) cache.preference = value
  }
  async function read() {
    const response = await requestPrivate(resource, { signal: deadline() })
    const value = (await response.json()) as Preference
    if (
      !Number.isSafeInteger(value.revision) ||
      value.revision < 0 ||
      (value.languageId !== null && typeof value.languageId !== 'string')
    )
      throw Error('Invalid language preference')
    // A newer preference, including a null tombstone, may refer to a newer book.
    if (checkingBook || value.revision !== (saved?.revision ?? 0)) {
      const requireFresh = checkingBook || !!saved
      checkingBook = true
      emit()
      await confirmBook(deadline(), requireFresh)
      checkingBook = false
    }
    remember(value)
    if (cache) cache.preferenceReadAt = Date.now()
    awaitingReadback = false
  }
  async function sync() {
    if (busy || signal.aborted) return
    busy = true
    try {
      while (!signal.aborted) {
        if (needsRead || !saved) {
          needsRead = false
          await read()
        }
        if (!pending) {
          if (!desired) break
          if (desired.id === saved?.languageId) {
            desired = undefined
            break
          }
          pending = {
            intent: desired,
            body: JSON.stringify({
              revision: saved!.revision,
              languageId: desired.id
            }),
            key: crypto.randomUUID()
          }
        }
        let receipt: { revision: number }
        try {
          const response = await requestPrivate(resource, {
            method: 'PATCH',
            signal: deadline(),
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': pending.key
            },
            body: pending.body
          })
          receipt = (await response.json()) as { revision: number }
          if (!Number.isSafeInteger(receipt.revision) || receipt.revision < 1)
            throw Error('Invalid language receipt')
        } catch (failure) {
          if (!(
            failure instanceof PrivateAPIError &&
            [400, 409].includes(failure.status)
          ))
            throw failure
          if (desired === pending.intent) desired = undefined
          pending = undefined
          checkingBook = true
          emit()
          await read()
          if (desired) continue
          error = 'Выбор изменился. Выберите язык ещё раз.'
          return
        }
        if (desired === pending.intent) desired = undefined
        // A replay can return a receipt older than a change from another device.
        if (!saved || saved.revision <= receipt.revision)
          remember({
            languageId: pending.intent.id,
            revision: receipt.revision
          })
        pending = undefined
        awaitingReadback = true
        emit()
        needsRead = true
      }
      error = ''
    } catch {
      error = pending
        ? 'Сохранение языка не подтверждено.'
        : awaitingReadback
          ? 'Язык сохранён. Не удалось проверить изменения с других устройств.'
          : 'Не удалось получить выбранный язык.'
      needsRead = true
    } finally {
      busy = false
      emit()
    }
  }
  return {
    refresh() {
      needsRead = true
      void sync()
    },
    retry() {
      error = ''
      needsRead = true
      void sync()
    },
    choose(id: string) {
      desired = { id }
      error = ''
      emit()
      void sync()
    }
  }
}
