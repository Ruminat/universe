import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { lstatSync } from 'node:fs'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout } from 'node:timers/promises'

const port = '4321'
const origin = 'http://localhost:' + port
let scratch
const stop = new AbortController()
const children = []
let failure

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => stop.abort())
}

async function createScratch(base) {
  const directory = await realpath(base)
  for (let parent = directory; ; parent = dirname(parent)) {
    if (lstatSync(join(parent, '.git'), { throwIfNoEntry: false })) {
      throw new Error('Временная папка должна быть вне Git-репозитория.')
    }
    if (dirname(parent) === parent) break
  }
  return mkdtemp(join(directory, 'universe-preview-'))
}

async function createPreviewDirectory() {
  const errors = []
  for (const base of new Set([tmpdir(), '/tmp', '/var/tmp'])) {
    try {
      return await createScratch(base)
    } catch (error) {
      errors.push(`${base} (${error.message})`)
    }
  }
  throw new Error(
    `Не удалось создать временную папку для локального запуска. ${errors.join(', ')}`
  )
}

function start(command, args, env) {
  stop.signal.throwIfAborted()
  const child = spawn(command, args, {
    env,
    stdio: 'inherit',
    detached: true
  })
  const closed = new Promise((resolve) => child.once('close', resolve))
  children.push({ child, closed })
  child.once('error', (error) => {
    failure ??= error
    stop.abort()
  })
  child.once('exit', (code, signal) => {
    if (stop.signal.aborted) return
    failure ??= new Error(`${command} завершился (${signal ?? code}).`)
    stop.abort()
  })
}

async function waitFor(url) {
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(120_000)])
  while (!signal.aborted) {
    const response = await fetch(url, { signal }).catch(() => undefined)
    if (response?.ok) {
      await response.body?.cancel()
      return
    }
    await response?.body?.cancel()
    await setTimeout(250, undefined, { signal })
  }
  signal.throwIfAborted()
}

async function availablePort(port, host) {
  const socket = createServer().listen(port, host)
  await once(socket, 'listening')
  const boundPort = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return String(boundPort)
}

try {
  await availablePort(Number(port), 'localhost')
  const apiPort = await availablePort(0, '127.0.0.1')
  const api = 'http://127.0.0.1:' + apiPort
  scratch = await createPreviewDirectory()
  const env = {
    ...process.env,
    TMPDIR: scratch,
    PUBLIC_UNIVERSE_LOCAL_ADMIN_EMAIL: 'admin@universe.com',
    UNIVERSE_FLASHCARD_ACTIVITY:
      process.env.UNIVERSE_FLASHCARD_ACTIVITY ?? 'admin@universe.com',
    UNIVERSE_PREVIEW_DIR: scratch,
    UNIVERSE_PREVIEW_AUTH_KEY: randomBytes(32).toString('hex'),
    UNIVERSE_PREVIEW_API_PORT: apiPort,
    UNIVERSE_PREVIEW_API_ORIGIN: 'https://localhost:' + port,
    UNIVERSE_PREVIEW_ORIGIN: origin,
    UNIVERSE_API_URL: api,
    UNIVERSE_WEB_TLS: ''
  }
  start('bash', ['scripts/visual-api.sh'], env)
  await waitFor(api + '/api/health')
  start(
    'npm',
    [
      'run',
      'dev:web',
      '--',
      '--config',
      'astro.local.config.ts',
      '--host',
      'localhost',
      '--port',
      port
    ],
    env
  )
  await waitFor(origin + '/')
  stop.signal.throwIfAborted()
  console.log(
    `\nUniverse готов. Страница входа: ${origin}/login · Почта: ${env.PUBLIC_UNIVERSE_LOCAL_ADMIN_EMAIL}\n`
  )
  await once(stop.signal, 'abort')
} catch (error) {
  if (!stop.signal.aborted) failure ??= error
} finally {
  stop.abort()
  for (const { child } of children) {
    if (!child.pid) continue
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch (error) {
      if (error.code !== 'ESRCH') failure ??= error
    }
  }
  await Promise.all(children.map(({ closed }) => closed))
  if (scratch) await rm(scratch, { recursive: true, force: true })
  if (failure) {
    console.error(failure.message)
    process.exitCode = 1
  }
}
