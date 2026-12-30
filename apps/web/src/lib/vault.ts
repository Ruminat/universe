// Шифрование карточки «Секреты» — только в браузере (WebCrypto).
// Ключ AES-256-GCM = PBKDF2(пин, соль = ключ устройства + случайная соль сейфа).
// Ключ устройства (32 случайных байта) живёт в localStorage и на сервер не уходит,
// поэтому файл сейфа без него не перебрать, даже если пин короткий.

// Дополнительные поля секрета (срок действия, CVC…). hidden — показывать точками, как значение.
// Поле необязательное: секреты старого формата без него открываются как есть.
export type Field = {
  id: string
  name: string
  value: string
  hidden?: boolean
}
export type Secret = {
  type?: 'phone'
  id: string
  name: string
  value: string
  fields?: Field[]
}
export type Group = { id: string; name: string; items: Node[] }
export type Node = Secret | Group
export type Vault = { items: Node[] }

// pl — длина пина, если он из одних цифр: поле ввода само отправляет пин, когда набраны все цифры
type Envelope = {
  v: 1 | 2
  iter: number
  dk: string
  pl?: number | undefined
  salt: string
  iv: string
  ct: string
}

export type Session = {
  version: 1 | 2
  key: CryptoKey
  salt: Uint8Array<ArrayBuffer>
  iter: number
  dk: string
  pl: number | undefined
}

const digitsLen = (pin: string) => (/^\d+$/.test(pin) ? pin.length : undefined)

const ITER = 600_000
const enc = new TextEncoder()
const dec = new TextDecoder()

export function b64(u: Uint8Array) {
  let binary = ''
  for (let i = 0; i < u.length; i += 32768)
    binary += String.fromCharCode(...u.subarray(i, i + 32768))
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function unb64(s: string): Uint8Array<ArrayBuffer> {
  const t = s.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) =>
    c.charCodeAt(0)
  )
}

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n))

export const newDeviceKey = () => b64(random(32))

// Короткий отпечаток ключа устройства: отличить «не тот ключ» от «не тот пин»
export async function fingerprint(device: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', unb64(device)))
  return b64(h.slice(0, 6))
}

async function derive(
  pin: string,
  device: string,
  salt: Uint8Array,
  iter: number
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    'raw',
    enc.encode(pin),
    'PBKDF2',
    false,
    ['deriveKey']
  )
  const d = unb64(device)
  const s = new Uint8Array(d.length + salt.length)
  s.set(d)
  s.set(salt, d.length)
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: s, iterations: iter },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

export async function newSession(
  pin: string,
  device: string
): Promise<Session> {
  const salt = random(16)
  return {
    version: 1,
    key: await derive(pin, device, salt, ITER),
    salt,
    iter: ITER,
    dk: await fingerprint(device),
    pl: digitsLen(pin)
  }
}

// v2: независимый ключ карточки без пина, полученный из случайного ключа аккаунта.
export async function deviceSession(
  device: string,
  salt = random(16)
): Promise<Session> {
  const base = await crypto.subtle.importKey(
    'raw',
    unb64(device),
    'HKDF',
    false,
    ['deriveKey']
  )
  const key = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt,
      info: enc.encode('universe:device-vault:v2')
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
  return {
    version: 2,
    key,
    salt,
    iter: 0,
    dk: await fingerprint(device),
    pl: undefined
  }
}

export async function openDevice(blob: string, device: string) {
  const env = JSON.parse(blob) as Envelope
  if (env.v !== 2) throw new Error('Неверный тип карточки')
  const session = await deviceSession(device, unb64(env.salt))
  const data = await reopen(blob, session)
  if (!data) throw new Error('Не удалось расшифровать карточку')
  return { session, data }
}

export async function seal(s: Session, data: Vault): Promise<string> {
  const iv = random(12)
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      s.key,
      enc.encode(JSON.stringify(data))
    )
  )
  const env: Envelope = {
    v: s.version,
    iter: s.iter,
    dk: s.dk,
    pl: s.pl,
    salt: b64(s.salt),
    iv: b64(iv),
    ct: b64(ct)
  }
  return JSON.stringify(env)
}

export const blobDevice = (blob: string) => (JSON.parse(blob) as Envelope).dk
export const blobPinLen = (blob: string) => (JSON.parse(blob) as Envelope).pl

export class WrongPin extends Error {}

export async function open(
  blob: string,
  pin: string,
  device: string
): Promise<{ session: Session; data: Vault }> {
  const env = JSON.parse(blob) as Envelope
  if (env.v !== 1) throw new Error('Неверный тип карточки')
  const salt = unb64(env.salt)
  const session: Session = {
    version: 1,
    key: await derive(pin, device, salt, env.iter),
    salt,
    iter: env.iter,
    dk: env.dk,
    pl: digitsLen(pin)
  }
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(env.iv) },
      session.key,
      unb64(env.ct)
    )
    return { session, data: JSON.parse(dec.decode(plain)) as Vault }
  } catch {
    throw new WrongPin()
  }
}

// Расшифровать новую версию с сервера уже открытым ключом (если пин не меняли на другом устройстве)
export async function reopen(blob: string, s: Session): Promise<Vault | null> {
  const env = JSON.parse(blob) as Envelope
  if (env.v !== s.version || env.salt !== b64(s.salt)) return null
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(env.iv) },
      s.key,
      unb64(env.ct)
    )
    return JSON.parse(dec.decode(plain)) as Vault
  } catch {
    return null
  }
}
