import { describe, expect, it } from 'vitest'
import {
  b64,
  blobPinLen,
  deviceSession,
  openDevice,
  newDeviceKey,
  newSession,
  open,
  reopen,
  seal,
  unb64,
  WrongPin,
  type Vault
} from './vault'

const data: Vault = {
  items: [
    { id: 'test', name: 'Тестовый секрет', value: 'synthetic-test-value' }
  ]
}

describe('шифрование сейфа', () => {
  it('кодирует байты в URL-safe base64 без потерь', () => {
    const bytes = Uint8Array.from([0, 127, 128, 254, 255])
    const encoded = b64(bytes)
    expect(encoded).not.toMatch(/[+/=]/)
    expect(unb64(encoded)).toEqual(bytes)
  })

  it('открывает данные тем же пином и ключом, сохраняет длину пина', async () => {
    const device = newDeviceKey()
    const session = await newSession('1234', device)
    const blob = await seal(session, data)
    expect(blob).not.toContain('synthetic-test-value')
    expect(blobPinLen(blob)).toBe(4)
    expect((await open(blob, '1234', device)).data).toEqual(data)
    expect(await reopen(blob, session)).toEqual(data)
    expect(await seal(session, data)).not.toBe(blob)
  })

  it('отклоняет неверный пин, чужой ключ и повреждённый шифртекст', async () => {
    const device = newDeviceKey()
    const session = await newSession('1234', device)
    const blob = await seal(session, data)
    await expect(open(blob, '5678', device)).rejects.toBeInstanceOf(WrongPin)
    await expect(open(blob, '1234', newDeviceKey())).rejects.toBeInstanceOf(
      WrongPin
    )
    const envelope = JSON.parse(blob) as { ct: string }
    const bytes = unb64(envelope.ct)
    bytes[0] = (bytes[0] ?? 0) ^ 1
    envelope.ct = b64(bytes)
    expect(await reopen(JSON.stringify(envelope), session)).toBeNull()
  })

  it('поддерживает старые пины с буквами и смену сессии', async () => {
    const device = newDeviceKey()
    const session = await newSession('legacy-pin', device)
    const blob = await seal(session, data)
    expect(blobPinLen(blob)).toBeUndefined()
    expect((await open(blob, 'legacy-pin', device)).data).toEqual(data)
    expect(await reopen(blob, await newSession('1234', device))).toBeNull()
  })
})

it('шифрует без пина отдельными ключами карточек, проверяет ключ устройства и тип', async () => {
  const device = newDeviceKey()
  const session = await deviceSession(device)
  const blob = await seal(session, data)
  expect(blob).not.toContain('synthetic-test-value')
  expect(blob).not.toContain(device)
  expect(blobPinLen(blob)).toBeUndefined()
  expect((await openDevice(blob, device)).data).toEqual(data)
  expect(await reopen(blob, session)).toEqual(data)
  expect(await reopen(blob, await deviceSession(device))).toBeNull()
  await expect(openDevice(blob, newDeviceKey())).rejects.toThrow(
    'Не удалось расшифровать карточку'
  )
  await expect(open(blob, '1234', device)).rejects.toThrow(
    'Неверный тип карточки'
  )
  await expect(
    openDevice(await seal(await newSession('1234', device), data), device)
  ).rejects.toThrow('Неверный тип карточки')
})
