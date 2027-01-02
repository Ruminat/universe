import { createHmac, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import base from './astro.config.mjs'

const origin = process.env.UNIVERSE_PREVIEW_ORIGIN
const apiOrigin = process.env.UNIVERSE_PREVIEW_API_ORIGIN
const directory = process.env.UNIVERSE_PREVIEW_DIR
const authKey = process.env.UNIVERSE_PREVIEW_AUTH_KEY
const api = process.env.UNIVERSE_API_URL
const adminEmail = process.env.PUBLIC_UNIVERSE_LOCAL_ADMIN_EMAIL
if (!origin || !apiOrigin || !directory || !authKey || !api || !adminEmail)
  throw new Error('Для локального просмотра запусти npm run dev.')
const loopbackOrigins = new Map(
  ['localhost', '127.0.0.1', '[::1]'].map((hostname) => {
    const url = new URL(origin)
    url.hostname = hostname
    return [url.host, url.origin]
  })
)
const database = join(directory, 'universe.sqlite')
const localCookie = 'universe-preview-session'

function signIn(database: string, authKey: string) {
  const token = randomBytes(32).toString('hex')
  const hash = createHmac('sha256', authKey).update(token).digest()
  const db = new DatabaseSync(database, {
    timeout: 3000
  })
  try {
    db.prepare(
      `INSERT INTO auth_sessions(token_hash, user_id, expires_at)
      SELECT ?, id, ? FROM users WHERE legacy_owner=1`
    ).run(hash, Math.floor(Date.now() / 1000) + 86_400)
  } finally {
    db.close()
  }
  return token
}

export default {
  ...base,
  vite: {
    ...base.vite,
    cacheDir: join(directory, 'vite'),
    plugins: [
      ...(base.vite?.plugins ?? []),
      {
        name: 'universe-local-sign-in',
        configureServer(server) {
          server.middlewares.use((request, response, next) => {
            if (request.url !== '/api/login/preview') return next()
            const requestOrigin = loopbackOrigins.get(
              request.headers.host ?? ''
            )
            if (
              !requestOrigin ||
              !['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(
                request.socket.remoteAddress ?? ''
              ) ||
              request.method !== 'POST' ||
              request.headers.origin !== requestOrigin ||
              request.headers['sec-fetch-site'] === 'cross-site'
            ) {
              response.writeHead(403).end()
              return
            }
            async function completeSignIn(sessionKey: string): Promise<void> {
              let body = ''
              for await (const chunk of request) {
                body += chunk
                if (body.length > 2048) {
                  response.writeHead(413).end()
                  return
                }
              }
              const email: unknown = JSON.parse(body)?.email
              if (
                typeof email !== 'string' ||
                email.trim().toLowerCase() !== adminEmail
              ) {
                response.writeHead(403).end()
                return
              }
              response
                .writeHead(204, {
                  'Cache-Control': 'no-store',
                  'Set-Cookie': `${localCookie}=${signIn(database, sessionKey)}; Path=/; HttpOnly; SameSite=Strict`
                })
                .end()
            }
            void completeSignIn(authKey).catch((error: unknown) => {
              if (!response.headersSent)
                response.writeHead(error instanceof SyntaxError ? 400 : 500)
              response.end()
            })
          })
        }
      }
    ],
    server: {
      ...base.vite?.server,
      strictPort: true,
      proxy: {
        ...base.vite?.server?.proxy,
        '/api': {
          target: api,
          configure(proxy) {
            // Go keeps its HTTPS origin and cookie rules. The loopback preview uses HTTP.
            proxy.on('proxyReq', (outgoing, request) => {
              const requestOrigin = loopbackOrigins.get(
                request.headers.host ?? ''
              )
              if (requestOrigin && request.headers.origin === requestOrigin)
                outgoing.setHeader('Origin', apiOrigin)
              if (request.headers.cookie)
                outgoing.setHeader(
                  'Cookie',
                  request.headers.cookie
                    .split(/;\s*/)
                    .filter((cookie) => cookie.startsWith(localCookie + '='))
                    .map(
                      (cookie) =>
                        '__Host-universe' + cookie.slice(localCookie.length)
                    )
                    .join('; ')
                )
            })
            proxy.on('proxyRes', (response) => {
              const cookies = response.headers['set-cookie']
              if (cookies)
                response.headers['set-cookie'] = cookies.map((cookie) =>
                  cookie.startsWith('__Host-universe=')
                    ? cookie
                        .replace(/^__Host-universe=/, localCookie + '=')
                        .replace(/;\s*Secure(?=;|$)/i, '')
                    : cookie
                )
            })
          }
        }
      }
    }
  }
} satisfies typeof base
