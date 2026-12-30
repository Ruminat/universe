import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Prettier invalidates its cache on its own version and options but not on
// plugin updates, so the cache file is also keyed by the lockfile.
const key = createHash('sha256')
  .update(readFileSync(new URL('../package-lock.json', import.meta.url)))
  .update(process.version)
  .digest('hex')
  .slice(0, 16)

// Prettier 3.10.1 can save a changed file's hash even on a parse error.
// Ignore older caches and publish only a successful run's private copy.
const cwd = fileURLToPath(new URL('../', import.meta.url))
const cache = join(cwd, 'node_modules/.cache/prettier', `v2-${key}.json`)
const pending = `${cache}.${randomUUID()}.tmp`
try {
  if (existsSync(cache)) copyFileSync(cache, pending)
  const result = spawnSync(
    'node_modules/.bin/prettier',
    [
      ...process.argv.slice(2),
      '--cache',
      '--cache-strategy',
      'content',
      '--cache-location',
      pending
    ],
    { cwd, stdio: 'inherit' }
  )
  if (result.error) throw result.error
  if (result.status === 0 && existsSync(pending)) renameSync(pending, cache)
  process.exitCode = result.status ?? 1
} finally {
  rmSync(pending, { force: true })
}
