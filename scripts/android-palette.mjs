import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = resolve(
  root,
  process.argv[2] ?? 'apps/android/app/build/generated/palette'
)
const palette = await readFile(
  resolve(root, 'apps/web/src/layouts/palette.css'),
  'utf8'
)
const colors = Object.fromEntries(
  [...palette.matchAll(/--([\w-]+):\s*(#[\da-f]{6})\s*;/gi)].map((m) => [
    m[1],
    m[2]
  ])
)
await mkdir(output, { recursive: true })
await writeFile(resolve(output, 'palette.json'), JSON.stringify(colors))
