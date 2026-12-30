import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { relative, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'parse5'

const dist = new URL('../../apps/web/dist/', import.meta.url)
const generated = new URL('./asset-manifest.generated.json', import.meta.url)
const release = process.env.UNIVERSE_RELEASE_SHA
if (release !== undefined && !/^[0-9a-f]{40}$/.test(release))
  throw new Error('Invalid release SHA')
const pages = ['/', '/flashcards/']
const notFoundPage = '/404.html'
const publicFiles = [
  '/favicon-16.png',
  '/favicon-32.png',
  '/icons/apple-touch-icon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-512.png',
  '/manifest.webmanifest'
]
const required = new Set([
  ...pages.map((page) => page + 'index.html'),
  notFoundPage,
  ...publicFiles
])
const hashedAsset =
  /^\/_astro\/[\w.-]+\.[\w-]{8}(?:_[\w]+)?\.(?:js|css|png|webp|woff2?)$/
const files = await readdir(dist, { recursive: true, withFileTypes: true })
const assets = []
const hashes = new Set()
let largest = 0
let count = 0

function inspect(node) {
  for (const attr of node.attrs ?? []) {
    if (attr.name.startsWith('on') || /^\s*javascript:/i.test(attr.value))
      throw new Error('Unexpected inline HTML handler')
  }
  if (
    node.tagName === 'script' &&
    !node.attrs.some(({ name }) => name === 'src')
  ) {
    const source = node.childNodes.map((child) => child.value).join('')
    hashes.add(createHash('sha256').update(source).digest('base64'))
  }
  for (const child of node.childNodes ?? []) inspect(child)
}

for (const entry of files) {
  if (entry.isDirectory()) continue
  count++
  const name =
    '/' + relative(fileURLToPath(dist), join(entry.parentPath, entry.name))
  if (!entry.isFile() || (!required.has(name) && !hashedAsset.test(name)))
    throw new Error('Unexpected staging asset path or type')
  const bytes = await readFile(new URL(name.slice(1), dist))
  largest = Math.max(largest, bytes.length)
  if (bytes.length > 25 * 1024 ** 2)
    throw new Error('Asset exceeds Workers limit')
  required.delete(name)
  if (name.endsWith('.html')) inspect(parse(bytes.toString('utf8')))
  if (hashedAsset.test(name)) assets.push(name)
}

if (required.size || !assets.length || count > 20_000)
  throw new Error('Incomplete staging build or Workers asset count exceeded')
const manifest = {
  pages,
  notFoundPage,
  publicFiles,
  assets: assets.sort(),
  hashes: [...hashes].sort(),
  release
}
await writeFile(generated, JSON.stringify(manifest) + '\n')
console.log(`Staging build: ${count} assets, largest ${largest} bytes`)
