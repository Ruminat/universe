import { beforeEach, expect, it, vi } from 'vitest'
import { requestPrivate, type privateSession } from './private-api'
import * as V from './vault'
import { setDeviceKey } from './vault-device'
import {
  type Card,
  cardEndpoint,
  cardsForPage,
  matchingKey,
  vaultDefaults,
  verifySharedPin
} from './vault-setup'

vi.mock(import('./private-api'), async (importOriginal) => ({
  ...(await importOriginal()),
  openContentCache: async () => undefined,
  privateSession: vi
    .fn<typeof privateSession>()
    .mockResolvedValue({ authenticated: true }),
  requestPrivate: vi.fn<typeof requestPrivate>(),
  accountStorageKey: (key: string) => key + '.user'
}))

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, value: string) => values.set(k, value)
  })
  vi.stubGlobal('window', globalThis)
  vi.clearAllMocks()
})

it('отдельный ключ не становится общим, в том числе после перезагрузки', () => {
  const first: Card = { id: 'first', kind: 'pin', dk: 'AAAAAAAA' }
  const separate: Card = {
    id: 'other',
    kind: 'pin',
    dk: 'BBBBBBBB',
    separateKey: true
  }
  const common: Card = { id: 'web', kind: 'device', dk: 'CCCCCCCC' }
  expect(vaultDefaults([])).toEqual({ dk: undefined, pinSource: undefined })
  expect(vaultDefaults([first, separate])).toEqual({
    dk: first.dk,
    pinSource: first
  })
  expect(vaultDefaults([common, first, separate])).toEqual({
    dk: common.dk,
    pinSource: first
  })
  expect(vaultDefaults([first, common, separate])).toEqual({
    dk: first.dk,
    pinSource: first
  })
})

it('сохраняет общий ключ веба и общий ПИН перенесённой карточки', () => {
  const migrated: Card = {
    id: 'first',
    kind: 'pin',
    dk: 'BBBBBBBB',
    migratedVault: true
  }
  const web: Card = { id: 'web', kind: 'device', dk: 'AAAAAAAA' }
  expect(vaultDefaults([migrated, web])).toEqual({
    dk: web.dk,
    pinSource: migrated
  })
  expect(vaultDefaults([migrated])).toEqual({
    dk: migrated.dk,
    pinSource: migrated
  })
})

it('исключает отдельный ключ и ПИН первой карточки', () => {
  const independent: Card = {
    id: 'first',
    kind: 'pin',
    dk: 'AAAAAAAA',
    separateKey: true,
    separatePin: true
  }
  const common: Card = { id: 'web', kind: 'pin', dk: 'BBBBBBBB' }
  expect(vaultDefaults([independent])).toEqual({
    dk: undefined,
    pinSource: undefined
  })
  expect(vaultDefaults([independent, common])).toEqual({
    dk: common.dk,
    pinSource: common
  })
})

it('сверяет пин с шифром первого сейфа, даже если его ключ импортирован вторым', async () => {
  const key = V.newDeviceKey()
  const original = await V.newSession('secret9', key)
  const source: Card = { id: 'first', kind: 'pin', dk: original.dk }
  const blob = await V.seal(original, { items: [] })
  vi.mocked(requestPrivate).mockImplementation(async () =>
    Response.json({ blob, rev: 1 })
  )
  const other = V.newDeviceKey()
  await setDeviceKey(other, await V.fingerprint(other))
  expect(await matchingKey(original.dk)).toBeNull()
  const { signal } = new AbortController()
  await expect(verifySharedPin(source, 'secret9', signal)).rejects.toThrow(
    /ключ/i
  )
  await setDeviceKey(key, original.dk)
  await expect(verifySharedPin(source, '1234', signal)).rejects.toBeInstanceOf(
    V.WrongPin
  )
  await expect(verifySharedPin(source, 'secret9', signal)).resolves.toBe(1)
  expect(requestPrivate).toHaveBeenLastCalledWith('/api/v1/cards/pin/first', {
    signal
  })
  expect(cardEndpoint({ id: 'second', kind: 'pin' })).toBe(
    '/api/v1/cards/pin/second'
  )
  expect(await matchingKey(await V.fingerprint(other))).toBe(other)
})

it('фильтрует карточки по странице и показывает непривязанные только на главной', () => {
  const cards: Card[] = [
    { id: 'legacy', kind: 'pin', dk: 'AAAAAAAA' },
    { id: 'home', kind: 'markdown', pageId: 'general' },
    { id: 'travel', kind: 'markdown', pageId: 'travel' },
    { id: 'orphan', kind: 'device', dk: 'AAAAAAAA', pageId: 'deleted-page' }
  ]
  const existing = ['general', 'travel']
  expect(
    cardsForPage(cards, {
      pageId: 'general',
      isHome: true,
      existingPageIds: existing
    }).map((c) => c.id)
  ).toEqual(['legacy', 'home', 'orphan'])
  expect(
    cardsForPage(cards, {
      pageId: 'travel',
      isHome: false,
      existingPageIds: existing
    }).map((c) => c.id)
  ).toEqual(['travel'])
  expect(
    cardsForPage(cards, {
      pageId: 'deleted-page',
      isHome: false,
      existingPageIds: existing
    })
  ).toEqual([])
  expect(
    cardsForPage(cards, { isHome: true, existingPageIds: [] }).map((c) => c.id)
  ).toEqual(['legacy', 'home', 'travel', 'orphan'])
})
