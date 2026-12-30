import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

test('a Prettier parse error cannot turn into a cache hit', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'prettier-cached-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const script = 'scripts/prettier-cached.mjs'
  mkdirSync(join(cwd, 'scripts'))
  copyFileSync(
    new URL('./prettier-cached.mjs', import.meta.url),
    join(cwd, script)
  )
  writeFileSync(join(cwd, 'package-lock.json'), '{}')
  mkdirSync(join(cwd, 'node_modules'))
  symlinkSync(
    new URL('../node_modules/.bin', import.meta.url),
    join(cwd, 'node_modules/.bin'),
    'dir'
  )

  const run = (mode, status) => {
    const result = spawnSync(process.execPath, [script, mode, 'input.js'], {
      cwd,
      encoding: 'utf8'
    })
    assert.ifError(result.error)
    assert.equal(result.status, status, result.stdout + result.stderr)
    return result.stdout
  }
  const input = join(cwd, 'input.js')
  const valid = 'const value = 1;\n'
  writeFileSync(input, valid)
  run('--check', 0)
  writeFileSync(input, 'const value =\n')
  run('--check', 2)
  run('--check', 2)
  run('--write', 2)
  writeFileSync(input, valid)
  assert.match(run('--write', 0), /\(cached\)/)
})
