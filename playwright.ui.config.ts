import { defineConfig, devices } from '@playwright/test'

const origin = 'http://127.0.0.1:14322'

export default defineConfig({
  testDir: './tests/ui',
  outputDir: './ignored/playwright-ui-results',
  forbidOnly: true,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: origin,
    browserName: 'chromium',
    channel: 'chromium',
    userAgent: devices['Pixel 7'].userAgent,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: 'ru-RU',
    serviceWorkers: 'block',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  },
  webServer: {
    command:
      'npm run dev:web -- --config astro.ui.config.ts --host 127.0.0.1 --port 14322',
    url: `${origin}/__ui/billing`,
    reuseExistingServer: false
  }
})
