import { defineConfig } from 'astro/config'

export default defineConfig({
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
    server: { strictPort: true }
  },
  integrations: [
    {
      name: 'universe-ui-stand',
      hooks: {
        'astro:config:setup': ({ command, injectRoute }) => {
          if (command !== 'dev') return
          injectRoute({
            pattern: '/__ui/billing',
            entrypoint: './src/ui-stand/billing.astro'
          })
          injectRoute({
            pattern: '/__ui/documents',
            entrypoint: './src/ui-stand/documents.astro'
          })
          injectRoute({
            pattern: '/__ui/404',
            entrypoint: './src/pages/404.astro'
          })
          injectRoute({
            pattern: '/__ui/vault-editors',
            entrypoint: './src/ui-stand/vault-editors.astro'
          })
          injectRoute({
            pattern: '/__ui/flashcards-rewards',
            entrypoint: './src/ui-stand/flashcards-rewards.astro'
          })
        }
      }
    }
  ]
})
