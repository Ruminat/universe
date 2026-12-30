import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { open } from '../apps/web/src/lib/vault.ts'

const input = JSON.parse(await readFile(process.argv[2], 'utf8'))
const result = await open(input.blob, input.pin, input.device)
assert.deepEqual(result.data, input.data)
