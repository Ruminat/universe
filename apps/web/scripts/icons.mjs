import sharp from 'sharp'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const bg = '#1b1917'
const logo = await readFile(
  new URL('../src/assets/logo-universe.png', import.meta.url)
)

/** @param {number} size @param {string} shape */
function mask(size, shape) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${shape}</svg>`
  )
}

/** @param {{ size: number, rounded: boolean, scale?: number, maskable?: boolean }} options */
async function icon({ size, rounded, scale = 1, maskable = false }) {
  const markSize = Math.round(size * scale)
  const offset = Math.floor((size - markSize) / 2)
  let mark = await sharp(logo)
    .resize(markSize, markSize)
    .extend({
      top: offset,
      left: offset,
      bottom: size - markSize - offset,
      right: size - markSize - offset,
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    })
    .png()
    .toBuffer()

  if (maskable) {
    // Отсекаем едва заметные пиксели за безопасной зоной, не обрезая иллюстрацию.
    mark = await sharp(mark)
      .composite([
        {
          input: mask(
            size,
            `<circle cx="${size / 2}" cy="${size / 2}" r="${size * 0.4 - 1}" fill="white"/>`
          ),
          blend: 'dest-in'
        }
      ])
      .png()
      .toBuffer()
  }

  /** @type {import('sharp').OverlayOptions[]} */
  const layers = [{ input: mark }]
  if (rounded) {
    layers.push({
      input: mask(
        size,
        `<rect width="${size}" height="${size}" rx="${(size * 6) / 32}" fill="white"/>`
      ),
      blend: 'dest-in'
    })
  }
  return sharp({
    create: { width: size, height: size, channels: 4, background: bg }
  })
    .composite(layers)
    .png()
    .toBuffer()
}

const out = new URL('../public/', import.meta.url)
await mkdir(new URL('icons/', out), { recursive: true })

const icons = [
  { name: 'favicon-16.png', size: 16, rounded: true },
  { name: 'favicon-32.png', size: 32, rounded: true },
  { name: 'icons/icon-192.png', size: 192, rounded: true },
  { name: 'icons/icon-512.png', size: 512, rounded: true },
  {
    name: 'icons/maskable-512.png',
    size: 512,
    rounded: false,
    scale: 0.8,
    maskable: true
  },
  { name: 'icons/apple-touch-icon.png', size: 180, rounded: false }
]

for (const { name, ...opts } of icons) {
  const png = await icon(opts)
  await writeFile(new URL(name, out), png)
  console.log(name)
}
