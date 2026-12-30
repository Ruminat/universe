import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'astro/config'

const legacyData = fileURLToPath(
  new URL('./src/data/', import.meta.url)
).replaceAll('\\', '/')
const tls = process.env.UNIVERSE_WEB_TLS
const api = process.env.UNIVERSE_API_URL || 'http://127.0.0.1:8090'

export default defineConfig({
  site: 'https://universe.shrek-labs.dev',
  build: { format: 'directory' },
  devToolbar: { enabled: false },
  vite: {
    resolve: { dedupe: ['react', 'react-dom'] },
    optimizeDeps: {
      include: [
        'react',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime'
      ]
    },
    plugins: [
      {
        name: 'account-shell',
        configureServer(server) {
          server.middlewares.use((request, _response, next) => {
            const raw = request.url ?? ''
            const pathname = raw.split('?')[0] ?? ''
            if (pathname === '/login') request.url = '/' + raw.slice(6)
            else if (/^\/p\/[a-z0-9][a-z0-9_-]{0,79}\/?$/.test(pathname))
              request.url = '/' + raw.slice(pathname.length)
            next()
          })
        }
      },
      {
        name: 'exclude-legacy-data',
        enforce: 'pre',
        load(id) {
          if (id.startsWith(legacyData))
            this.error(
              'Legacy data is reserved for Android and import. Web must use the runtime API.'
            )
        }
      }
    ],
    // Go обслуживает API и страницу входа на том же origin.
    server: {
      ...(tls
        ? {
            https: {
              cert: readFileSync(tls + '.crt'),
              key: readFileSync(tls + '.key')
            }
          }
        : {}),
      proxy: { '/api': api, '/login.js': api }
    }
  }
})
