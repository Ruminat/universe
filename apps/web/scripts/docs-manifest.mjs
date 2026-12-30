// Собирает приватный манифест документов (ignored/universe-import-data/docs.json).
//
//   npm run docs:manifest                 # папка по умолчанию
//   npm run docs:manifest -- /путь/к/docs
//
// Заметки *.md пропускаются: в них реквизиты в открытом виде.
// Файлы подписи (*.sig) прикрепляются к подписанному файлу.

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(
  process.argv[2] ?? path.join(os.homedir(), 'Yandex.Disk.localized/docs')
)
const out = new URL(
  '../../../ignored/universe-import-data/docs.json',
  import.meta.url
)

/** @param {string} name */
const skip = (name) =>
  name.startsWith('.') || name.toLowerCase().endsWith('.md')

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (skip(e.name)) return []
    const full = path.join(dir, e.name)
    return e.isDirectory() ? walk(full) : [full]
  })
}

/** @typedef {{ hash: string, path: string, size: number, modified: string, sigs?: string[], same?: string[] }} ManifestFile */
/** @type {ManifestFile[]} */
const all = walk(root).map((full) => {
  const st = fs.statSync(full)
  const hash = crypto
    .createHash('md5')
    .update(fs.readFileSync(full))
    .digest('hex')
  return {
    hash,
    path: path.relative(root, full).split(path.sep).join('/').normalize('NFC'),
    size: st.size,
    modified: st.mtime.toISOString().slice(0, 10)
  }
})

const byPath = new Map(all.map((f) => [f.path, f]))
/** @param {string} p */
const isSig = (p) => p.toLowerCase().endsWith('.sig')

// К какому файлу относится подпись:
// «Договор.pdf.sig», «Договор.pdf.1 (10).sig», «Договор(2).pdf.sig» → «Договор.pdf»;
// «Справка.sig» → единственный файл «Справка.*» в той же папке.
/** @param {string} sig */
function signedFile(sig) {
  const base = sig.slice(0, -4)
  const candidates = [
    base,
    base.replace(/\.\d+(?: \(\d+\))?$/, ''),
    base.replace(/\(\d+\)(\.[^./]+)$/, '$1')
  ]
  for (const c of candidates) {
    const f = byPath.get(c)
    if (f && !isSig(f.path)) return f
  }
  const sameStem = all.filter(
    (f) => !isSig(f.path) && f.path.replace(/\.[^./]+$/, '') === base
  )
  return sameStem.length === 1 ? sameStem[0] : undefined
}

const files = []
for (const f of all) {
  const target = isSig(f.path) && signedFile(f.path)
  if (target) {
    ;(target.sigs ??= []).push(f.path)
    continue
  }
  files.push(f)
}

files.sort((a, b) => a.path.localeCompare(b.path, 'ru'))
for (const f of files) f.sigs?.sort((a, b) => a.localeCompare(b, 'ru'))

// Точные копии (одинаковое содержимое) — чтобы показать, где ещё лежит тот же файл
const byHash = Map.groupBy(files, (f) => f.hash)
for (const f of files) {
  const same = (byHash.get(f.hash) ?? [])
    .filter((o) => o !== f)
    .map((o) => o.path)
  if (same.length) f.same = same
}
const manifest = files.map(({ hash: _hash, ...file }) => file)

fs.mkdirSync(new URL('.', out), { recursive: true, mode: 0o700 })
fs.writeFileSync(
  out,
  JSON.stringify({ source: 'Яндекс Диск / docs', files: manifest }, null, 2) +
    '\n',
  { mode: 0o600 }
)
const sigs = files.reduce((n, f) => n + (f.sigs?.length ?? 0), 0)
console.log(
  `${files.length} файлов (+${sigs} подписей) → ${path.relative(process.cwd(), fileURLToPath(out))}`
)
